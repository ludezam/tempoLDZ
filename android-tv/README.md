# Tempo LDZ para Android TV

Aplicativo em tela cheia para Android TV, projetores e dispositivos com Android 8.0+ (API 26). A WebView abre o site Tempo LDZ e adapta os controles ao controle remoto.

## Versão 1.7.1

- Banner Android TV em 1280×720 pixels, com recurso drawable-nodpi.
- Pacote: br.com.ldz.tempotv · versionCode: 18 · Android 8.0+.
- APK: Tempo-LDZ.apk, assinado com a chave das versões anteriores.
- Release: [Tempo LDZ 1.7.1](https://github.com/ludezam/tempoLDZ/releases/tag/v1.7.1)
- Código-fonte: [Tempo-LDZ-Android-TV-source-1.7.1.zip](https://github.com/ludezam/tempoLDZ/blob/main/android-tv/Tempo-LDZ-Android-TV-source-1.7.1.zip)

## Versão 1.7

- Pacote: br.com.ldz.tempotv
- APK: Tempo-LDZ.apk (nome usado pelo TV-LDZ)
- versionCode: 17
- minSdk: 26 · targetSdk: 34
- Cinco cartões de Mais informações em uma linha, com a previsão de 12 horas mantida em duas fileiras.
- Contornos roxos removidos dos controles.
- Tela de fundo em tela cheia com seletor de modo leve ou normal no topo central. Use ↓ na previsão para abrir e ↑ para voltar.
- Assinatura compatível com as versões anteriores.
- Release: [Tempo LDZ 1.7](https://github.com/ludezam/tempoLDZ/releases/tag/v1.7)
- Código-fonte: [Tempo-LDZ-Android-TV-source-1.7.zip](https://github.com/ludezam/tempoLDZ/blob/main/android-tv/Tempo-LDZ-Android-TV-source-1.7.zip)

## Correções anteriores

- O mapa mantém o zoom escolhido mesmo ao reabrir ou atualizar a URL do radar.
- Toques seguidos de zoom são agrupados para evitar recargas repetidas.
- As setas mudam o foco dos controles do mapa em uma sequência direta, sem medir posições na tela.
- O site na raiz do repositório não é alterado pelo APK.

## Compilar no Windows

O script `build-apk.ps1` usa o JDK e o SDK Android de `tools.local.json` e a chave de assinatura local em `.android`. Esses arquivos e a chave privada não fazem parte do pacote-fonte público.

1. Copie `tools.example.json` para `tools.local.json` e ajuste os caminhos do JDK e SDK.
2. Disponibilize localmente a mesma chave usada nas versões anteriores.
3. Execute `./build-apk.ps1` no PowerShell.

O APK aparece em `outputs/Tempo-LDZ.apk`. Para atualizar, preserve o nome do arquivo, incremente `versionCode` e atualize `versionName` no Gradle e no script de build.
