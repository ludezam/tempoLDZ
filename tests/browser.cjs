// Testes de integração com respostas locais determinísticas; nenhuma API real é chamada.
const { chromium, devices } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const root = path.resolve(__dirname, '..');

function previsao(temperatura = 22, chuva = .1, codigo = 51) {
    const time = Array.from({ length: 48 }, (_, i) =>
        `2026-11-${i < 24 ? '11' : '12'}T${String(i % 24).padStart(2, '0')}:00`);
    const weatherCodes = time.map(() => 0);
    for (const [i, code] of [[22, 63], [23, 51], [24, 53], [25, 80], [26, 95], [27, 1], [31, 51], [32, 63]]) {
        weatherCodes[i] = code;
    }
    return {
        timezone: 'America/Sao_Paulo', utc_offset_seconds: -10800,
        current: { time: '2026-11-11T21:45', temperature_2m: temperatura,
            apparent_temperature: 26, relative_humidity_2m: 93, wind_speed_10m: 6,
            wind_direction_10m: 75, precipitation: chuva, cloud_cover: 100, weather_code: codigo },
        daily: { time: ['2026-11-11', '2026-11-12'],
            sunrise: ['2026-11-11T05:30', '2026-11-12T05:31'],
            sunset: ['2026-11-11T18:30', '2026-11-12T18:31'] },
        hourly: { time, temperature_2m: time.map(() => temperatura),
            precipitation_probability: time.map(() => 65), precipitation: time.map(() => .2),
            weather_code: weatherCodes }
    };
}

(async () => {
    const server = http.createServer((req, res) => {
        const file = new URL(req.url, 'http://localhost').pathname;
        const name = file === '/' ? 'index.html' : file.slice(1);
        if (!['index.html', 'script.js', 'style.css'].includes(name)) {
            res.writeHead(404); return res.end();
        }
        res.setHeader('Content-Type', name.endsWith('.js') ? 'text/javascript' :
            name.endsWith('.css') ? 'text/css' : 'text/html');
        res.end(fs.readFileSync(path.join(root, name)));
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    let browser;
    try {
        browser = await chromium.launch(process.env.CHROMIUM_PATH
            ? { executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox'] } : {});
        const origin = `http://127.0.0.1:${server.address().port}`;
        for (const perfil of ['desktop', 'android', 'iphone']) {
            const mobile = perfil !== 'desktop';
            const context = await browser.newContext({
                ...(mobile ? devices[perfil === 'iphone' ? 'iPhone 13' : 'Pixel 5'] :
                    { viewport: { width: 1280, height: 900 } }),
                timezoneId: perfil === 'desktop' ? 'Pacific/Auckland' : 'America/Sao_Paulo'
            });
            await context.addInitScript(() => {
                Object.defineProperty(navigator, 'hardwareConcurrency', { value: 8 });
                window.opcoesGPS = [];
                navigator.geolocation.getCurrentPosition = (ok, erro, opcoes) => {
                    window.opcoesGPS.push(opcoes);
                    ok({ coords: { latitude: -20.81972, longitude: -49.37944, accuracy: 30 } });
                };
            });
            const page = await context.newPage();
            const erros = [];
            let chamadasRadar = 0, chamadasReverse = 0, chamadasClima = 0, falhar = false;
            let atrasar = false, liberar, inicioAtrasada;
            let consulta = previsao();
            let radarCenario = 'indisponível', mapaPng, mascaraPng, ecoForaPng, ecoUnicoPng;
            let quadroEm, chamadasIndice = 0, chamadasTile = 0, liberarTile;
            let sinalizarTile;
            const cors = { 'Access-Control-Allow-Origin': '*' };
            page.on('pageerror', e => erros.push(e.message));
            await page.route('**/*', async route => {
                const url = new URL(route.request().url());
                if (url.origin === origin) return route.continue();
                if (url.pathname.endsWith('/forecast')) {
                    chamadasClima++;
                    assert.equal(url.searchParams.get('forecast_days'), '2');
                    const dados = structuredClone(consulta);
                    if (atrasar) {
                        atrasar = false;
                        inicioAtrasada();
                        await new Promise(resolve => liberar = resolve);
                    }
                    try {
                        return await route.fulfill(falhar ? { status: 503, json: {} } : { json: dados });
                    } catch (e) {
                        // O AbortController pode cancelar a consulta enquanto o teste a retém.
                        if (!/closed|cancel|invalid|disposed/i.test(e.message)) throw e;
                    }
                }
                if (url.pathname.endsWith('/search')) {
                    const nome = url.searchParams.get('name');
                    return route.fulfill({ json: { results: nome === 'Inexistente' ? [] : [
                        { name: 'São José do Rio Preto', admin1: 'São Paulo', country: 'Brasil',
                            latitude: -20.81972, longitude: -49.37944 },
                        { name: 'Campinas', admin1: 'São Paulo', country: 'Brasil',
                            latitude: -22.9, longitude: -47.06 }
                    ] } });
                }
                if (url.hostname === 'api.rainviewer.com') {
                    chamadasIndice++;
                    if (radarCenario === 'indisponível') return route.fulfill({ status: 503, headers: cors });
                    const atraso = radarCenario === 'antigo' ? 1_201 : 60;
                    return route.fulfill({ headers: cors, json: {
                        host: 'https://tilecache.rainviewer.com',
                        radar: { past: [{ time: quadroEm - atraso, path: '/v2/radar/012345abcdef' }] }
                    } });
                }
                if (url.hostname === 'tilecache.rainviewer.com') {
                    const cobertura = url.pathname.includes('/coverage/');
                    if (!cobertura) {
                        chamadasTile++;
                        assert.match(url.pathname, /^\/v2\/radar\/012345abcdef\/256\/7\/\d+\/\d+\/2\/0_0\.png$/);
                    }
                    if (!cobertura && radarCenario === 'atrasado') {
                        sinalizarTile();
                        await new Promise(resolve => liberarTile = resolve);
                    }
                    if (cobertura && radarCenario === 'sem cobertura') {
                        return route.fulfill({ headers: cors, status: 503 });
                    }
                    return route.fulfill({ headers: cors, contentType: 'image/png',
                        body: cobertura ? mascaraPng : radarCenario === 'eco longe' ? ecoForaPng :
                            radarCenario === 'eco único' ? ecoUnicoPng : mapaPng });
                }
                if (url.pathname.endsWith('/reverse')) chamadasReverse++;
                if (url.hostname === 'www.rainviewer.com') {
                    assert.notEqual(await page.locator('#tempAtual').textContent(), '--°');
                    assert.equal(await page.locator('.previsao-card').count(), 12);
                    chamadasRadar++;
                }
                return route.fulfill({ body: '<html>Radar simulado</html>', contentType: 'text/html' });
            });
            const mapaInicial = page.waitForRequest(req => req.url().startsWith('https://www.rainviewer.com/map.html'));
            await page.goto(origin);
            await page.waitForFunction(() => document.querySelector('#tempAtual').textContent === '22°');
            const leve = perfil === 'android';
            assert.equal(await page.locator('html').evaluate(e => e.classList.contains('modo-leve')), leve);
            assert.equal(await page.locator('.star').count(), leve ? 120 : 350);
            assert.equal(await page.locator('.cloud').count(), leve ? 0 : 38);
            assert.equal(await page.locator('.drop').count(), leve ? 50 : 100);
            assert.equal(await page.locator('.previsao-card').count(), 12);
            assert.equal((await page.locator('.previsao-card .hora').first().textContent()).trim(), '22:00');
            const cartoes = page.locator('.previsao-card');
            const icones = cartoes.locator('.icone svg');
            const hrefs = await icones.locator('use').evaluateAll(nodes => nodes.map(node => node.getAttribute('href')));
            assert.equal(await icones.count(), 12); // Um único SVG por cartão.
            const fase = hrefs[5].match(/^#ldz-noite-(.+)$/)?.[1];
            assert.ok(fase);
            for (const [i, hora, rotulo] of [[0, '22:00', 'Chuva'], [1, '23:00', 'Garoa'],
                [2, '00:00', 'Garoa'], [3, '01:00', 'Chuva']]) {
                assert.equal((await cartoes.nth(i).locator('.hora').textContent()).trim(), hora);
                assert.equal(hrefs[i], `#ldz-chuva-noite-${fase}`);
                assert.match(await icones.nth(i).getAttribute('aria-label'), new RegExp(`^${rotulo},`));
            }
            assert.equal(hrefs[4], '#ldz-trovao');
            assert.equal(hrefs[8], '#ldz-sol');
            assert.equal(hrefs[9], '#ldz-garoa');
            assert.equal(hrefs[10], '#ldz-chuva');
            assert.match(await cartoes.nth(1).locator('.chuva').textContent(), /0\.2mm - 65%/);
            assert.equal(await page.locator('symbol[id^="ldz-chuva-noite-"]').count(), 8);
            assert.equal(await page.locator('symbol[id^="ldz-chuva-noite-"] use').evaluateAll(
                nodes => nodes.every(node => document.getElementById(node.getAttribute('href').slice(1)))), true);
            if (process.env.TEMPO_ICON_PREVIEW && perfil === 'desktop') {
                await cartoes.nth(1).screenshot({ path: process.env.TEMPO_ICON_PREVIEW });
            }
            assert.match(await page.locator('#statusChuva').textContent(), /Chovendo agora/);
            assert.equal(await page.locator('#horaLocal').count(), 0);
            assert.equal(await page.locator('#cidadeAtual').textContent(), 'Local atual');
            assert.equal(await page.locator('#cidadeAtual').getAttribute('title'), null);
            assert.equal(await page.locator('#coordenadasLocalizacao').textContent(), '');
            assert.equal(await page.locator('#detalhesLocalizacao').evaluate(e => e.open), false);
            await page.click('#controleLocalizacao');
            await page.waitForFunction(() => document.querySelector('#coordenadasLocalizacao').textContent.includes('-20.820, -49.379'));
            await page.click('#controleLocalizacao');
            await page.waitForFunction(() => document.querySelector('#coordenadasLocalizacao').textContent === '');

            await page.locator('#mapaRadar').scrollIntoViewIfNeeded();
            await mapaInicial; // O iframe é carregado sem clicar em nenhum controle.
            const climaAntes = chamadasClima;
            const radarAntes = chamadasRadar;
            await page.click('#btnModo');
            assert.equal(await page.locator('#btnModo').getAttribute('aria-pressed'), String(!leve));
            assert.equal(await page.locator('.star').count(), leve ? 350 : 120);
            assert.equal(await page.locator('.cloud').count(), leve ? 38 : 0);
            assert.equal(await page.locator('.drop').count(), leve ? 100 : 50);
            assert.equal(await page.locator('#tempAtual').textContent(), '22°');
            await page.click('#btnModo');
            assert.equal(await page.locator('#btnModo').getAttribute('aria-pressed'), String(leve));
            assert.equal(await page.locator('.star').count(), leve ? 120 : 350);
            assert.equal(await page.locator('.cloud').count(), leve ? 0 : 38);
            assert.equal(chamadasClima, climaAntes);
            assert.equal(chamadasRadar, radarAntes);
            await page.click('#controleLocalizacao');
            await page.waitForFunction(() => document.querySelector('#coordenadasLocalizacao').textContent.length > 0);
            assert.equal(chamadasReverse, 0);
            assert.equal(await page.evaluate(() => opcoesGPS[0].maximumAge), 300000);

            assert.equal(await page.locator('#mapaRadar').getAttribute('loading'), 'lazy');

            await page.fill('#cidade', 'Rio');
            await page.waitForSelector('.cidade-item');
            await page.locator('.cidade-item').first().click();
            await page.waitForFunction(() => document.querySelector('#cidadeAtual').textContent.includes('São Paulo'));
            assert.equal(await page.locator('.cidade-item').count(), 0);
            assert.equal(await page.locator('#detalhesLocalizacao').isVisible(), false);
            assert.equal(await page.locator('#coordenadasLocalizacao').textContent(), '');
            assert.equal(chamadasRadar, 1); // Mesmas coordenadas não recarregam o iframe.

            await page.fill('#cidade', 'Cam');
            await page.waitForSelector('.cidade-item');
            await page.press('#cidade', 'ArrowUp'); // Começa pela última opção.
            await page.press('#cidade', 'Enter');
            await page.waitForFunction(() => document.querySelector('#cidadeAtual').textContent.startsWith('Campinas'));
            await page.waitForFunction(() => document.querySelector('#mapaRadar').src.includes('-22.9,-47.06'));

            consulta = previsao(23, 0, 3);
            await page.click('#btnGPS');
            await page.waitForFunction(() => document.querySelector('#tempAtual').textContent === '23°');
            assert.equal(await page.locator('.drop').count(), 0); // 65% de chance não é chuva atual.
            assert.match(await page.locator('#infoChuvaAtual').textContent(), /65%/);
            assert.equal(await page.evaluate(() => opcoesGPS.at(-1).maximumAge), 0);

            consulta = previsao(10, 0, 3);
            atrasar = true;
            const iniciada = new Promise(resolve => inicioAtrasada = resolve);
            await page.click('#btnGPS');
            await iniciada;
            consulta = previsao(25, .1, 51);
            await page.fill('#cidade', 'Cam');
            await page.press('#cidade', 'Enter');
            await page.waitForFunction(() => document.querySelector('#tempAtual').textContent === '25°');
            liberar();
            await page.waitForTimeout(100);
            assert.equal(await page.locator('#tempAtual').textContent(), '25°');

            await page.fill('#cidade', 'Inexistente');
            await page.press('#cidade', 'Enter');
            await page.waitForFunction(() => document.querySelector('#mensagemBusca').textContent.includes('Nenhuma'));
            falhar = true;
            await page.click('#btnGPS');
            await page.waitForFunction(() => document.querySelector('#statusChuva').textContent.includes('Não foi possível atualizar'));
            for (const [code, texto] of [[1, 'negada'], [2, 'indisponível'], [3, 'esgotado']]) {
                await page.evaluate(code => {
                    navigator.geolocation.getCurrentPosition = (ok, erro) => erro({ code });
                }, code);
                await page.click('#btnGPS');
                assert.match(await page.locator('#cidadeAtual').textContent(), new RegExp(texto));
            }
            if (perfil === 'desktop') {
                const fabricarPng = async (x, y, w) => Buffer.from(await page.evaluate(([x,y,w]) => {
                    const c = document.createElement('canvas');
                    c.width = c.height = 256;
                    const ctx = c.getContext('2d');
                    ctx.fillStyle = '#009ad5';
                    if (w) ctx.fillRect(x, y, w, 1);
                    return c.toDataURL().split(',')[1];
                }, [x,y,w]), 'base64');
                [mapaPng, mascaraPng, ecoForaPng, ecoUnicoPng] = await Promise.all([
                    fabricarPng(113, 146, 3), fabricarPng(0, 0, 0),
                    fabricarPng(50, 50, 3), fabricarPng(113, 146, 1)
                ]);
                falhar = false;
                consulta = previsao(24, 0, 3);
                consulta.hourly.precipitation_probability.fill(0);
                consulta.hourly.precipitation.fill(0);
                consulta.hourly.weather_code.fill(0);
                quadroEm = Math.floor(Date.now() / 1000);
                radarCenario = 'atrasado';
                const tileIniciou = new Promise(resolve => sinalizarTile = resolve);
                await page.reload();
                await tileIniciou;
                assert.equal(await page.locator('#tempAtual').textContent(), '24°');
                assert.match(await page.locator('#statusChuva').textContent(), /Tempo Estável/);
                assert.equal(await page.locator('#sinalRadar').isVisible(), false);
                assert.match(await page.locator('#mapaRadar').getAttribute('src'), /rainviewer\.com\/map\.html/);
                radarCenario = 'chuva';
                liberarTile();
                await page.locator('#sinalRadar').waitFor({ state: 'visible' });
                assert.match(await page.locator('#sinalRadar').textContent(), /Radar indica chuva na região/);
                assert.match(await page.locator('#statusChuva').textContent(), /Sem chuva no modelo/);
                assert.equal(await page.locator('.drop').count(), 0);
                const indiceAntes = chamadasIndice, tilesAntes = chamadasTile;
                await page.click('#btnGPS');
                await page.locator('#sinalRadar').waitFor({ state: 'visible' });
                assert.equal(chamadasIndice, indiceAntes);
                assert.equal(chamadasTile, tilesAntes);

                for (const cenario of ['antigo', 'indisponível', 'sem cobertura', 'eco longe', 'eco único']) {
                    radarCenario = cenario;
                    const alvo = page.waitForResponse(r => cenario === 'sem cobertura' ? r.url().includes('/coverage/') :
                        cenario.startsWith('eco ') ? r.url().includes('/v2/radar/') : r.url().includes('weather-maps.json'));
                    const antes = chamadasTile;
                    await page.reload();
                    await alvo;
                    await page.waitForTimeout(220);
                    assert.equal(await page.locator('#tempAtual').textContent(), '24°');
                    assert.equal(await page.locator('#sinalRadar').isVisible(), false, cenario);
                    if (cenario === 'antigo' || cenario === 'indisponível') assert.equal(chamadasTile, antes);
                }
                // Um quadro da cidade anterior não pode alterar o resultado ao chegar atrasado.
                radarCenario = 'atrasado';
                const tileAntigo = new Promise(resolve => sinalizarTile = resolve);
                await page.reload();
                await tileAntigo;
                const soltar = liberarTile;
                radarCenario = 'eco longe';
                await page.fill('#cidade', 'Cam');
                await page.waitForSelector('.cidade-item');
                await page.press('#cidade', 'ArrowUp');
                await page.press('#cidade', 'Enter');
                await page.waitForFunction(() => document.querySelector('#cidadeAtual').textContent.startsWith('Campinas'));
                soltar();
                await page.waitForTimeout(400);
                assert.equal(await page.locator('#sinalRadar').isVisible(), false);
                console.log('Radar: previsão primeiro, sinal regional, cache, quadro antigo, falha, falta de cobertura, ruído e troca de cidade OK');
            }
            assert.deepEqual(erros, []);
            await context.close();
            console.log(`${perfil}: privacidade, troca de visual e regressão de previsão/busca/radar OK`);
        }
    } finally {
        if (browser) await browser.close();
        await new Promise(resolve => server.close(resolve));
    }
})().catch(erro => { console.error(erro); process.exitCode = 1; });

