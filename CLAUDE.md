# CLAUDE.md — Afinador (guitar tuner)

Leia este arquivo inteiro antes de qualquer coisa. Depois leia o `SPEC.md`. O `SPEC.md` é a fonte da verdade do produto e do design.

## O que estamos construindo, em uma frase

Um afinador de guitarra e baixo **grátis**, para **iPhone**, feito como **app web (PWA)**. Ele escuta a corda pelo microfone, mostra se ela está grave ou aguda, e deixa trocar de afinação sem pagar nada.

## Regras que nunca mudam

1. **Tudo que aparece na tela é em inglês.** Os textos exatos estão no `SPEC.md`. Não invente textos novos sem perguntar.
2. **Sem paywall, sem anúncios, sem login, sem rastreamento.** O áudio é processado no aparelho. Nada é gravado nem enviado.
3. **Tecnologia simples:** HTML + CSS + JavaScript puro (ES modules). Sem React, sem framework, sem etapa de build obrigatória. Pode usar Vite só para servidor de desenvolvimento, se ajudar, mas o resultado final precisa rodar como arquivos estáticos.
4. **Áudio:** Web Audio API + `getUserMedia`. Detecção de pitch feita por nós (YIN ou MPM/McLeod). Nada de biblioteca de áudio pesada.
5. **Hospedagem:** GitHub Pages (HTTPS). O microfone só funciona em HTTPS ou em `localhost`.
6. **O design já foi decidido.** Siga as telas em `design/screens/` e as medidas e cores do `SPEC.md`. Se algo não estiver claro, pergunte antes de inventar.
7. **Precisão primeiro.** A detecção de pitch é a parte mais importante. Ela é feita e testada **antes** da interface bonita.

## Onde está cada coisa

| Caminho | O que é |
|---|---|
| `SPEC.md` | Explicação completa: telas, estados, cores, textos, lógica, ordem de trabalho |
| `design/screens/*.png` | Imagem de cada tela, como ela deve ficar |
| `design/source/*.dc.html` | O código das telas no editor de design. **Não roda sozinho** (depende do editor). Use só para copiar valores exatos: cores, tamanhos, CSS do vidro, fórmulas |
| `design/references/*.png` | Imagens de inspiração que o dono do projeto escolheu |

O arquivo mais útil em `design/source/` é o `Main.dc.html`: no fim dele tem um `<script>` com a lógica de cor, a régua de cents e os textos. Os outros arquivos com nome curto (`Afinada`, `Longe`, `Quase`...) só mostram a tela principal em estados diferentes.

## Como rodar no computador

```bash
# qualquer servidor estático serve
python3 -m http.server 8000
# abra http://localhost:8000
```

Para testar **no iPhone de verdade** é preciso HTTPS. O jeito mais simples: publicar no GitHub Pages e abrir o link no Safari do iPhone.

## Como trabalhar

- Siga a ordem das etapas do `SPEC.md` (seção "Ordem de trabalho"). Uma etapa por vez.
- Ao terminar cada etapa, confira os "critérios de pronto" dela antes de seguir.
- Commits pequenos, com mensagem clara do que mudou.
- Se uma decisão de design ou de produto não estiver no `SPEC.md`, **pergunte**. Não adivinhe.
