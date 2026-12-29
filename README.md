# Boteco Presidente

O jogo de cartas Presidente numa mesa de boteco, para Android. Joga-se sozinho contra o computador ou online com até seis pessoas, em português ou inglês. Irmão do Bluff Harbour: mesma estrutura, outro jogo.

**[Baixar o APK](https://github.com/VeigaPunk/boteco-presidente/releases/latest)** (Android 8 ou mais novo). Abra o arquivo no celular e permita instalar desta fonte.

*Presidente, the Brazilian card game, for Android: solo or online for up to six, in Portuguese and English. Download the APK from the link above.*

## iPhone e iPad

O mesmo jogo, na mesma mesa online, em `ios/` (iOS 16 ou mais novo). Não está na App Store: o arquivo `.ipa` se instala com SideStore, AltStore ou Sideloadly, que o assinam com o seu Apple ID. Com um Apple ID gratuito a assinatura vale 7 dias e o SideStore e o AltStore a renovam.

O GitHub Actions (`.github/workflows/ios.yml`) compila num Mac, confere o `.ipa` e joga uma rodada inteira no simulador de iPhone; o arquivo sai no artefato `boteco-presidente-ipa`. Ainda não foi testado num iPhone de verdade. A música é Ogg Vorbis: iPhones com iOS antigo, sem suporte a esse formato, ficam só com os efeitos. Em segundo plano o iOS mantém uma mesa online por cerca de 30 segundos.

## Regras

- Um baralho de 52 cartas, de 3 a 6 jogadores. Ordem: 3 4 5 6 7 8 9 10 J Q K A 2. Naipe não conta.
- Quem abre joga uma carta, um par, uma trinca ou uma quadra. Os outros cobrem com a mesma quantidade, de valor maior, ou passam. O 2 limpa a mesa na hora.
- Na primeira rodada começa quem tem o 3 de paus, e ele entra na jogada. Depois abre o Presidente.
- Cargos pela ordem de saída: Presidente +2, Vice +1, neutros 0, Vice-cu −1, Cu −2. Com três jogadores não há vices.
- Troca entre rodadas: o Cu entrega as duas melhores ao Presidente e recebe duas quaisquer; o Vice-cu e o Vice trocam uma.
- Regras da casa em "Montar a mesa": quem passa fica fora até limpar (ligada), revolução com quadra, o Cu começa, nomes de família (Bobo no lugar de Cu), passar sozinho, 3, 5 ou 10 rodadas, três níveis.

## Código

| Onde | O quê |
| --- | --- |
| `logic.js` | Regras, computador e conselho do garçom. Puro e determinístico, sem DOM. |
| `client.js` | Telas, entrada e sessões (sozinho, anfitrião, convidado). |
| `src/table.js`, `src/render.js`, `src/cards.js` | Cartas na mesa, cenário em canvas, desenho do baralho. |
| `src/room.js`, `src/net.js` | Salas online: o anfitrião comanda; PeerJS só apresenta os aparelhos. Ninguém recebe a mão dos outros. |
| `src/i18n.js` | Todos os textos, PT e EN. |
| `android/` | O aplicativo: uma WebView com os arquivos deste repositório. |
| `ios/` | O aplicativo para iPhone e iPad: uma WKWebView com os mesmos arquivos. |

```sh
node tests/rules.mjs && node tests/room.mjs   # testes
python3 -m http.server                        # jogar no navegador
tools/build-apk.sh                            # APK assinado (JDK 17+, Android SDK 36)
```

O APK leva só arquivos versionados no git. A chave de assinatura fica fora do repositório, em `~/.config/boteco-presidente/`. Sem ela não dá para atualizar um aplicativo já instalado.

As fontes são SIL OFL 1.1 (`assets-src/fonts/`) e o PeerJS é MIT (`vendor/peerjs/LICENSE`).
