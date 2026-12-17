# SPEC — Afinador (guitar tuner)

Este documento explica o app inteiro, devagar e passo a passo. Se você só puder ler uma coisa, leia a seção **1** e a seção **5**.

As imagens de cada tela estão em `design/screens/`. Sempre que este texto falar de uma tela, abra a imagem com o mesmo número.

---

## 1. A ideia, bem simples

Imagine que você tem uma guitarra. Cada corda precisa tocar uma nota certa. Quando a corda está "frouxa" demais, o som fica **grave** (baixo). Quando está "apertada" demais, o som fica **agudo** (alto).

O app faz quatro coisas:

1. **Escuta** a corda pelo microfone do iPhone.
2. **Descobre** qual nota está tocando e o quanto ela está longe da nota certa.
3. **Mostra** isso de um jeito fácil: uma régua com uma luz, uma frase ("Tighten a little" = "aperte um pouco") e **uma cor no fundo da tela**.
4. **Muda de cor** conforme a corda chega perto da nota certa: vermelho quando está longe, amarelo quando está perto, **verde quando está certa**.

Quando uma corda fica certa, o app marca ela com um ✓ e passa sozinho para a próxima.

Os outros apps cobram para trocar de afinação (Drop D, Open G etc.). **Este é grátis.**

---

## 2. Palavras que você vai ver aqui

| Palavra | O que significa |
|---|---|
| **Hz (hertz)** | O "número" do som. Quanto maior, mais agudo. A corda Lá (A2) certa vibra a 110 Hz. |
| **Cent** | Um pedacinho muito pequeno de distância entre notas. 100 cents = meio tom. Afinadores mostram o erro em cents. |
| **−12 cents** | A corda está 12 cents **abaixo** (grave, frouxa). Precisa **apertar**. |
| **+8 cents** | A corda está 8 cents **acima** (aguda, apertada). Precisa **afrouxar**. |
| **Afinação (tuning)** | O conjunto de notas de todas as cordas. Ex.: Standard = E A D G B E. |
| **A4 / referência** | A nota Lá central. O padrão é 440 Hz. Todo o resto é calculado a partir dela. |
| **Modo cromático** | O app mostra qualquer nota, sem pensar em cordas. Serve para instrumentos ou afinações que não estão na lista. |
| **Glass (vidro)** | O estilo dos botões e cartões: transparentes, borrando o fundo, como no iPhone. |

---

## 3. Tecnologia

- **App web (PWA)** com `manifest.json` e service worker, para funcionar offline e ser adicionado à Tela de Início do iPhone.
- **HTML + CSS + JavaScript puro.** Sem framework.
- **Microfone:** `navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } })`. Desligue esses três filtros: eles atrapalham a leitura da nota.
- **Áudio:** `AudioContext` + um `AudioWorklet` (preferido) ou `AnalyserNode` para pegar blocos de amostras.
- **Detecção de pitch:** YIN ou MPM (McLeod). Escreva nós mesmos.
  - Use janela de pelo menos **4096 amostras** (a 48 kHz). Motivo: a corda mais grave do baixo (E1) vibra a 41,2 Hz, e o algoritmo precisa de pelo menos 2 ciclos completos dentro da janela.
  - Faixa útil: **30 Hz a 1.200 Hz**.
- **iPhone (Safari) tem duas regras importantes:**
  1. O `AudioContext` só começa depois que a pessoa **toca em algum botão**. Por isso existe a tela de permissão com o botão "Allow microphone".
  2. O microfone só funciona em **HTTPS** (ou `localhost`).
- **Fonte:** Outfit (Google Fonts), pesos 200, 300, 400, 500 e 600. **Hospede os arquivos da fonte junto com o app** (não dependa do Google em tempo de execução), para funcionar offline.
- **Salvar preferências:** `localStorage` (instrumento, número de cordas, afinação escolhida, A4, modo de detecção, favoritas, afinações personalizadas).

---

## 4. O design em geral (vale para todas as telas)

### 4.1 Tamanho
Desenhado para **390 × 844 pontos** (iPhone padrão). Use `env(safe-area-inset-*)` para não ficar embaixo do relógio e da barra de baixo.

### 4.2 Fundo com gradiente (a parte mais importante do visual)
O fundo é **quase preto** (`#05080A`) com uma **"chama" de luz colorida e borrada subindo de baixo**, como as imagens `design/references/ref-gradient-*.png`.

É feito com um SVG que ocupa a tela toda, com estas camadas, nesta ordem:

1. Duas elipses de cor **verde-petróleo** (`side`) nas laterais: uma em (40, 660) de raio 150×340, outra em (360, 600) de raio 130×380.
2. Uma forma de "chama" (`plume`) subindo do fundo da tela. A altura dela muda (veja 5.3).
3. Uma elipse quente no rodapé (`core`) em (175, 860), raio 150×120.
4. Tudo isso com **desfoque gaussiano de 38** (`feGaussianBlur stdDeviation="38"`).
5. Por cima, um gradiente escuro do topo para baixo (o topo fica bem escuro, para o texto aparecer).
6. Por cima, uma elipse escura borrada atrás da régua, em (195, 392), raio 230×80, cor `#05080A`, opacidade 0,5. Ela existe só para os números da régua aparecerem melhor.
7. Por último, **granulação** (ruído): `feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2"`, em branco, opacidade baixa (~0,55 do filtro). Isso dá aquele aspecto de "foto com grão".

O código exato está em `design/source/Main.dc.html` (primeiro `<svg>` e a função `renderVals`).

### 4.3 Vidro (glass)
Todos os botões, cartões e a barra de navegação usam o mesmo vidro:

```css
background: rgba(255,255,255,0.08);
border: 1px solid rgba(255,255,255,0.24);
box-shadow: inset 0 1px 0 rgba(255,255,255,0.28), 0 10px 30px rgba(0,0,0,0.18);
backdrop-filter: blur(24px) saturate(180%);
-webkit-backdrop-filter: blur(24px) saturate(180%);
```

**Item selecionado** (aba ativa, corda atual, botão escolhido): o vidro fica **mais claro e tingido com a cor do momento** (veja 5.3):

```css
background: <cor do momento com 30% de opacidade>;
border: 1px solid <cor do momento com 75–90% de opacidade>;
box-shadow: inset 0 1px 0 rgba(255,255,255,0.5), 0 0 20px <cor do momento com 45%>;
```

**Nunca** use um botão branco sólido. O padrão é sempre vidro.

### 4.4 Texto e cores
- Texto sempre **branco** (`#FFFFFF`). Textos secundários: branco com 70–85% de opacidade.
- No cartão de vidro, use `text-shadow: 0 1px 14px rgba(0,0,0,0.3)` para o texto não sumir quando o fundo atrás está claro.
- Cores de estado: vermelho/laranja = longe, âmbar = perto, verde = certo. Valores exatos em 5.3.

### 4.5 Tamanhos de letra (fonte Outfit)
| Uso | Tamanho | Peso |
|---|---|---|
| Nota grande (A, E, B…) | 136 px | 200 |
| Número da oitava ao lado da nota | 30 px | 300 |
| Frase de instrução no cartão | 32 px | 300 |
| Frase "Play a string" | 36 px | 200 |
| Títulos de tela (Tunings) | 40 px | 300 |
| Frequência (109.2 Hz) | 15 px | 400 |
| Etiquetas pequenas (chips) | 13 px | 500 |
| Barra de navegação | 15 px | 500 |

Números que mudam (Hz, cents) usam `font-variant-numeric: tabular-nums`, para não "pular" de largura.

### 4.6 Áreas de toque
Todo botão tem **no mínimo 44 × 44 pontos**.

---

## 5. A tela principal: o afinador

Abra `design/screens/01-tuner-tighten-a-little.png`.

### 5.1 O que tem na tela, de cima para baixo

| # | Elemento | Posição (topo, em pontos) | O que faz |
|---|---|---|---|
| 1 | **Seletor de afinação** (vidro, à esquerda) | 56 | Mostra "Standard" e as notas "E A D G B E". Tocar abre a folha de favoritas (tela 05). |
| 2 | **Botão de modo** (vidro, à direita) | 56 | Ícone de diapasão + texto "Chromatic". Liga o modo cromático. No modo cromático, o texto vira "Strings". |
| 3 | **Nota grande** | 132 | A letra da nota (A) e a oitava pequena (2) ao lado. |
| 4 | **Frequência** | logo abaixo | "109.2 Hz" |
| 5 | **Linha de status** | logo abaixo | "Good signal · A4 440 Hz" (pequena, 60% de opacidade) |
| 6 | **Régua de cents** | 318 | Veja 5.2 |
| 7 | **Cartão de vidro** | 520 | Etiquetas, frase de instrução e as cordas. Veja 5.4 |
| 8 | **Barra de navegação** (vidro, centralizada) | 24 do rodapé | "Tuner" e "Tunings". A aba ativa usa o vidro selecionado. |

### 5.2 A régua de cents (como o afinador "mostra o erro")
Abra `01` (−12), `06` (−5), `02` (0) e `08` (−34) lado a lado.

- Uma régua horizontal de **−50 a +50 cents**, ocupando 342 pontos de largura.
- **Um tracinho por cent** (101 tracinhos):
  - a cada 1 cent: 8 pt de altura, opacidade 0,28
  - a cada 5 cents: 15 pt, opacidade 0,5
  - a cada 10 cents: 24 pt, opacidade 0,8
  - o **zero**: 40 pt, opacidade 1, mais grosso (1,6 pt)
- Números embaixo: **−40, −20, +20, +40**. Nas pontas, "♭ flat" (esquerda) e "sharp ♯" (direita).
- Uma **faixa** em volta do zero, de **−3 a +3 cents**. Normalmente quase invisível (branco 8%). Quando a corda está dentro dela, a faixa acende com a cor do momento.
- Um **feixe de luz** vertical na posição exata do erro:
  - linha branca de 2,5 pt, com um brilho borrado da cor do momento por trás
  - em cima do feixe, o número: "−12", "+8"…
  - **quando está dentro de ±3 cents**, o feixe fica **mais grosso (4 pt)** e o número vira um **✓**. Assim quem não enxerga cores também sabe que está certo.
- Sem som, o feixe **some**.

**Posição do feixe:** `x = 4 + (cents + 50) / 100 × 342`. Limite os cents entre −50 e +50 na hora de desenhar.

### 5.3 A cor do momento (fundo + detalhes)
Esta é a regra mais importante do visual.

**A cor segue o erro da corda que está tocando agora.** Não segue quantas cordas já foram afinadas.

1. Calcule a **proximidade** `p` (de 0 a 1):
   ```js
   p = clamp((25 - Math.abs(cents)) / 22, 0, 1)
   // |cents| >= 25 → p = 0   (longe)
   // |cents| <= 3  → p = 1   (certo)
   ```
   Sem som: use `p = 0.35` e deixe o brilho todo do fundo com opacidade 0,55.

2. Misture três cores, de 0 → 0,5 → 1:

   | Peça | p = 0 (longe) | p = 0,5 (perto) | p = 1 (certo) |
   |---|---|---|---|
   | `plume` (chama) | `#FF5A2E` | `#FFB238` | `#3EE07A` |
   | `core` (rodapé) | `#D91E1E` | `#F27A1A` | `#0FA860` |
   | `accent` (vidro selecionado, brilho do feixe, aba ativa) | `#FF6A3D` | `#FFC04D` | `#4DF08A` |
   | `side` (laterais) | `#0E4A4E` | — | `#0B4A3A` (mistura direta de 0 a 1) |

   Mistura = interpolação linear de cada canal R, G e B.

3. **A chama sobe** quando chega perto: altura `rise = 300 + p × 330` pontos, medida do rodapé.

4. **Movimento:** a cor muda com transição de **400 ms**, `ease-out`. A chama sobe e desce junto. (Mais em 8.)

Quando a pessoa troca de corda, a nova corda normalmente começa longe, então o fundo volta naturalmente para vermelho/laranja.

### 5.4 O cartão de vidro (embaixo)
Abra `01`, `02`, `09` e `10`.

**Linha de cima:**
- Etiqueta da corda: "String 5 · A2" (as cordas contam de baixo para cima: a mais fina é a 1, a mais grossa é a 6).
- Etiqueta do modo de detecção: "Auto" ou, no manual, um cadeado + "Manual" (tela 10). No manual, o fundo dessa etiqueta fica tingido com a cor do momento.
- À direita: botão redondo de **alto-falante** ("Play reference A2"). Ele toca a nota certa da corda por uns 2 segundos (onda senoidal suave ou um timbre parecido com corda), para afinar de ouvido.

**Frase de instrução (32 pt):** veja a tabela da seção 6.

**Linha pequena (14 pt), só quando ela diz algo útil:**
- afinada: "Next: String 4 · D3"
- confirmando: "Confirming the note"
- sem som: "Play an open string near the mic" (no manual: "Play string 5 · A2")
- tudo afinado: "Ready to play"
- nos outros casos, **não mostra nada**. Não repita Hz nem cents aqui: eles já estão em cima.

**Fileira de cordas:** um círculo de vidro por corda (46 pt; 40 pt se tiver 7 ou 8 cordas), com a letra da nota.
- corda atual: vidro selecionado (cor do momento) + letra em negrito
- corda já afinada: vidro esverdeado + **✓** pequeno ao lado da letra
- corda que falta: vidro normal
- **confirmando** (tela 09): em volta da corda atual aparece um **anel branco** que vai enchendo como um relógio (veja 5.5)
- Tocar numa corda **trava** a detecção nela (vira modo manual para aquela corda).

### 5.5 Confirmação (para não "afinar sem querer")
O ponteiro de um afinador real treme. Se a gente marcasse a corda como afinada no primeiro instante em que passa pelo zero, ela seria marcada errado.

Regra:
1. Quando a corda entra na faixa **±3 cents**, começa um cronômetro.
2. Enquanto ela continua na faixa, o **anel branco** em volta da corda enche. Frase: **"Hold it…"**.
3. Se ficar **0,8 s** seguidos na faixa: corda confirmada. Aparece o ✓, a frase vira **"In tune"** e a linha pequena mostra a próxima corda.
4. Se sair da faixa antes disso, o anel **zera**.
5. Depois de **0,6 s** confirmada, o app **avança sozinho** para a próxima corda que ainda não foi afinada (no modo Auto).
6. Quando todas estão confirmadas: frase **"All in tune"**, linha pequena "Ready to play", todas as cordas com ✓, e o fundo fica verde.

### 5.6 Como o app sabe qual corda está tocando (modo Auto)
1. Detecte a frequência `f`.
2. Para cada corda da afinação atual, calcule a distância em cents: `1200 × log2(f / fCorda)`.
3. A corda com a **menor distância absoluta** é a corda tocada.
4. Use um pouco de "teimosia" (histerese): só troque de corda se a nova corda ganhar por mais de ~50 cents durante ~150 ms. Isso evita pular entre cordas por causa de harmônicos.

**Frequência de cada nota:**
```js
// midi: C4 = 60, A4 = 69
freq = A4 * 2 ** ((midi - 69) / 12)   // A4 = 440 por padrão (ajustável de 415 a 466)
cents = 1200 * Math.log2(fDetectada / fAlvo)
```

**Modo Manual:** a pessoa escolhe a corda tocando no círculo dela. O app mede tudo em relação a essa corda, mesmo que a pessoa toque outra.

### 5.7 Sem som (tela 03)
Quando o volume do microfone está muito baixo (RMS abaixo de um limite, por exemplo −50 dBFS) ou o detector não tem confiança:
- A nota grande some e aparece **"Play a string"** (36 pt, peso 200).
- O feixe some.
- Etiqueta: "No string". Frase: **"Listening…"**.
- Linha de status: "No signal".
- O fundo fica com menos brilho.

**Sinal:** "Good signal" (forte e confiável), "Fair signal" (fraco ou com ruído), "No signal".

### 5.8 Modo cromático (tela 04)
- O seletor de afinação vira só a palavra "Chromatic". O botão da direita vira "Strings".
- O app mostra **qualquer nota** (as 12 notas, com sustenidos: C, C♯, D…).
- A régua funciona igual, medindo contra a nota mais próxima.
- No cartão: etiqueta "Chromatic mode", a frase de instrução e **dois blocos de vidro**: "Target" (frequência certa da nota, ex.: 233.1 Hz) e "Octave" (ex.: 3).
- Não tem fileira de cordas nem botão de alto-falante.

### 5.9 Folha de favoritas (tela 05)
Abre quando a pessoa toca no seletor de afinação.
- Fundo da tela escurece um pouco (`rgba(0,0,0,0.25)`).
- Uma folha de vidro sobe de baixo: título "Favorites", subtítulo "Guitar · 6 strings".
- Lista das afinações favoritas, cada uma com nome e notas. A atual tem ✓.
- Última linha: "All tunings ›" leva para a aba Tunings.
- Tocar fora da folha fecha.

---

## 6. Textos exatos da tela principal

| Situação | Frase grande | Linha pequena |
|---|---|---|
| \|cents\| > 15, grave | **Tighten more** | — |
| \|cents\| > 15, agudo | **Loosen more** | — |
| 6 < \|cents\| ≤ 15, grave | **Tighten a little** | — |
| 6 < \|cents\| ≤ 15, agudo | **Loosen a little** | — |
| 3 < \|cents\| ≤ 6 | **Almost there** | — |
| dentro de ±3, segurando | **Hold it…** | Confirming the note |
| confirmada | **In tune** | Next: String 4 · D3 |
| todas confirmadas | **All in tune** | Ready to play |
| sem som | **Listening…** | Play an open string near the mic |

Grave = cents negativo (corda frouxa, precisa **apertar** = tighten).
Agudo = cents positivo (corda apertada demais, precisa **afrouxar** = loosen).

Rótulos de acessibilidade (VoiceOver):
- círculo de corda: "String 5, A2, playing now" / "String 6, E2, in tune"
- régua: "12 cents flat" / "In tune" / "No reading"
- alto-falante: "Play reference A2"

---

## 7. Outras telas

### 7.1 Permissão do microfone (tela 11)
Aparece **na primeira vez** que o app abre.
- Fundo com gradiente **azul** (`plume #3D8BFF`, `core #2E5BD9`).
- Ícone de microfone num círculo de vidro.
- Título (34 pt, peso 300): **"The tuner needs to hear your instrument"**
- Texto: **"Sound is analyzed on your device. Nothing is recorded or sent."**
- Botão grande de vidro claro, largura total: **"Allow microphone"**. Ao tocar: cria/retoma o `AudioContext` e chama `getUserMedia`.
- Rodapé: "Your iPhone will ask you to confirm."

### 7.2 Microfone bloqueado (tela 12)
Aparece se a pessoa negou o microfone.
- Fundo com gradiente **vermelho** (`plume #FF5A2E`, `core #D91E1E`).
- Ícone de microfone riscado.
- Título: **"Microphone blocked"**. Texto: **"Without the microphone, the tuner can’t hear your strings."**
- Passos numerados:
  1. "Open the iPhone Settings app"
  2. **[PENDENTE]** o caminho exato até a permissão do microfone. **Confirmar num iPhone com iOS 26 antes de escrever.** Pode ser diferente quando o app está no Safari ou instalado na Tela de Início.
  3. "Choose Allow and come back to the tuner"
- Botão: **"Try again"**. Rodapé: "After allowing access, tap Try again."

### 7.3 Aba Tunings (tela 13)
Tudo em cartões de vidro, fundo com gradiente âmbar suave.
- Título **"Tunings"** e subtítulo com o resumo: "Guitar · 6 strings · Standard".
- **Instrument**
  - **Type:** controle segmentado "Guitar | Bass"
  - **Strings:** guitarra "6 strings | 7 strings | 8 strings"; baixo "4 strings | 5 strings | 6 strings"
  - Trocar o tipo ou o número de cordas volta a afinação para Standard.
- **Other options**
  - **Reference** ("A4 pitch"): botões − e + e o valor "440 Hz" no meio. Vai de 415 a 466, de 1 em 1.
  - **String detection:** "Automatic | Manual". Texto de ajuda: "The app recognizes the string you play" / "You pick the string yourself".
- **Listas de afinações**, agrupadas (veja a seção 9). Cada linha: nome, notas e uma **estrela** à direita para favoritar. A afinação escolhida tem ✓ verde. Tocar na linha escolhe a afinação.
- **Custom:** linha "+ New tuning", que abre a tela 14. Afinações personalizadas salvas aparecem aqui.
- Barra de navegação embaixo, com "Tunings" ativa.

**Controle segmentado:** trilho de vidro (`rgba(255,255,255,0.08)`); a opção escolhida usa vidro selecionado (`rgba(255,255,255,0.24)` + `inset 0 1px 0 rgba(255,255,255,0.45), inset 0 0 0 1px rgba(255,255,255,0.3)`).

### 7.4 New tuning (tela 14)
- Topo: "Cancel" (esquerda), **"New tuning"** (centro), "Save" (direita).
- Campo **"Name"**, com valor inicial "My tuning".
- Lista das cordas (6 a 1), cada uma com: número, nota (ex.: D2), frequência e botões **−** / **+** (meio tom para baixo ou para cima). Limite: até 7 semitons abaixo e 5 acima da nota Standard daquela corda.
- Corda alterada: a linha pequena fica **âmbar** (`#FFC04D`) e mostra a diferença: "73.4 Hz · −2 semitones".
- Botão de texto "Reset to Standard".
- Interruptor "Add to favorites".
- Embaixo: "Result" e as notas finais grandes: "D A D G B E".
- "Save" guarda no `localStorage` e volta para Tunings.

---

## 8. Movimento

| O quê | Como |
|---|---|
| Feixe da régua | Suavização exponencial (~120 ms). Ignore variações menores que 0,5 cent, para não tremer. |
| Cor do fundo e do vidro | Transição de 400 ms, `ease-out`. |
| Altura da chama | Acompanha a cor, mesma transição. |
| Anel de confirmação | Enche em 0,8 s enquanto a corda fica em ±3 cents. Zera se sair. |
| ✓ da corda confirmada | Escala de 0,8 para 1 em 200 ms. |
| Avançar de corda | 0,6 s depois da confirmação. |
| **Reduzir movimento** (`prefers-reduced-motion`) | Sem animações de escala. Cor e feixe mudam sem transição. |

Use `requestAnimationFrame` para desenhar. Mantenha 60 fps.

---

## 9. Lista de afinações (dados)

As notas vão da corda mais grossa para a mais fina. **Use exatamente estas oitavas**, porque elas definem a frequência certa.

### Guitarra 6 cordas
| Grupo | Nome | Notas |
|---|---|---|
| Standard | Standard | E2 A2 D3 G3 B3 E4 |
| Standard | Half step down | E♭2 A♭2 D♭3 G♭3 B♭3 E♭4 |
| Drop | Drop D | D2 A2 D3 G3 B3 E4 |
| Drop | Drop C♯ | C♯2 G♯2 C♯3 F♯3 A♯3 D♯4 |
| Drop | Drop C | C2 G2 C3 F3 A3 D4 |
| Open | Open G | D2 G2 D3 G3 B3 D4 |
| Open | Open D | D2 A2 D3 F♯3 A3 D4 |
| Open | DADGAD | D2 A2 D3 G3 A3 D4 |

### Guitarra 7 cordas
| Grupo | Nome | Notas |
|---|---|---|
| Standard | Standard | B1 E2 A2 D3 G3 B3 E4 |
| Standard | Half step down | B♭1 E♭2 A♭2 D♭3 G♭3 B♭3 E♭4 |
| Drop | Drop A | A1 E2 A2 D3 G3 B3 E4 |

### Guitarra 8 cordas
| Grupo | Nome | Notas |
|---|---|---|
| Standard | Standard | F♯1 B1 E2 A2 D3 G3 B3 E4 |
| Drop | Drop E | E1 B1 E2 A2 D3 G3 B3 E4 |

### Baixo 4 cordas
| Grupo | Nome | Notas |
|---|---|---|
| Standard | Standard | E1 A1 D2 G2 |
| Standard | Half step down | E♭1 A♭1 D♭2 G♭2 |
| Drop | Drop D | D1 A1 D2 G2 |

### Baixo 5 cordas
| Grupo | Nome | Notas |
|---|---|---|
| Standard | Standard | B0 E1 A1 D2 G2 |
| Drop | Drop A | A0 E1 A1 D2 G2 |

### Baixo 6 cordas
| Grupo | Nome | Notas |
|---|---|---|
| Standard | Standard | B0 E1 A1 D2 G2 C3 |

Favoritas padrão: Standard, Half step down, Drop D, Open G.

---

## 10. Ordem de trabalho

Faça uma etapa por vez. Só passe para a próxima quando os critérios de pronto estiverem OK.

### Etapa 1 — Motor de detecção de pitch (sem interface bonita)
- Módulo `pitch.js` com YIN ou MPM, recebendo blocos de amostras e devolvendo `{ freq, confidence, rms }`.
- Módulo `music.js` com: nota mais próxima, cents, frequência de cada nota, conversão de nomes ("A♯3").
- Página de teste simples que mostra freq, nota e cents em texto.
- **Testes automáticos com tons gerados** (senoide e onda com harmônicos) para: 41,2 Hz (E1), 82,41 Hz (E2), 110 Hz (A2), 329,63 Hz (E4), e para desvios de −12, −3, 0, +3 e +8 cents.
- **Pronto quando:** erro ≤ 1 cent nos tons gerados e sem confundir oitava (E2 não vira E3).

### Etapa 2 — Microfone e permissões
- Telas 11 e 12. `AudioContext` começa só depois do toque em "Allow microphone".
- Detectar permissão negada e mostrar a tela 12.
- **Pronto quando:** no iPhone (via GitHub Pages), o app lê uma corda real e mostra a nota.

### Etapa 3 — Tela principal
- Layout da seção 5, régua, cartão, barra de navegação.
- Lógica de corda automática (5.6), confirmação (5.5), avanço de corda.
- Sem som (5.7).
- **Pronto quando:** afinar as 6 cordas de uma guitarra real do começo ao fim, com ✓ em todas e "All in tune".

### Etapa 4 — Fundo com gradiente e cor do momento
- Seção 4.2 e 5.3, com transições (seção 8).
- **Pronto quando:** comparando lado a lado com as telas 08 (longe), 01 (perto), 06 (quase) e 02 (afinada), as cores batem.

### Etapa 5 — Tunings, favoritas, New tuning, cromático, manual, A4
- Telas 04, 05, 10, 13 e 14. Dados da seção 9. `localStorage`.
- **Pronto quando:** trocar para Drop D e afinar a 6ª corda em D2; criar uma afinação personalizada, salvar, fechar o app e ela continuar lá.

### Etapa 6 — PWA e publicação
- `manifest.json`, ícones, service worker (offline), fonte hospedada localmente.
- Publicar no GitHub Pages.
- **Pronto quando:** "Adicionar à Tela de Início" no iPhone, abrir pelo ícone e o microfone funcionar. **Teste isso cedo:** web apps instalados na Tela de Início do iOS já tiveram problemas com microfone. Se falhar, documente e avise.

---

## 11. Pendências e cuidados

1. **Caminho dos Ajustes no iOS 26** para liberar o microfone (tela 12): confirmar num aparelho real.
2. **Microfone em web app instalado na Tela de Início:** testar na Etapa 6. No Safari normal funciona. Instalado, já houve bugs no passado.
3. **O iPhone não vibra por web app:** o Safari não tem a API de vibração. O aviso de "afinada" é só visual (e sonoro, se quisermos um "clique" curto).
4. **Tela apagando durante a afinação:** pesquisar se a Screen Wake Lock API funciona no web app instalado no iOS 26 antes de prometer isso.
5. **Contraste:** onde o brilho do fundo fica forte, texto pequeno sobre vidro pode perder contraste. Mantenha o `text-shadow` do cartão e confira no aparelho.

---

## 12. Fora do escopo (por enquanto)

- Widget da Tela de Início.
- App nativo (Swift) e App Store.
- Metrônomo, acordes, aulas.
- Ilustração da mão da guitarra (foi testada e removida do design).
