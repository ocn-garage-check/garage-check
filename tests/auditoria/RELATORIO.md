# Auditoria de precisão — aba Endereço (critérios DC-2)

Data: 16/12/2026. Reproduzir: `node tests/auditoria/simulacao.mjs 2000 <semente>` e `node tests/auditoria/fuzz-arquivos.mjs 2000`.

## Método

1. **Simulação com verdade conhecida.** 6.000 históricos de rastreador gerados (3 sementes × 2.000), de 10 a 35 dias, para nove perfis cuja resposta certa é conhecida: mora no endereço, trabalha à noite, viaja às vezes, guarda o carro em estacionamento (declarado ou não), endereço falso longe, endereço falso perto (300–900 m), dorme em dois lugares (misto) e fraudador que dorme no endereço em ~40% das noites.
2. **Ruídos do mundo real**, sorteados de forma independente: erro de GPS (4–25 m), saltos de GPS, posições a cada 5–120 min com o carro parado, rastreador que não transmite desligado, GPS que demora a fixar ao ligar (até 3 km), dias sem sinal, arquivo sem ignição, ignição vazia em linhas, ignição travada ("sempre ligada"), velocidade com ruído parado, exportação em UTC, garagem subterrânea (posições derivam 50–300 m), condomínio grande (garagem a 80–160 m do ponto), vaga que varia na rua, erro do ponto do imóvel (0–60 m) e uso de ponto aproximado (250–1.200 m).
3. **Verificação difusa da leitura de arquivos.** O mesmo histórico escrito de 2.000 formas (separador, decimal, formato de data, nome e ordem das colunas, ignição em seis vocabulários, linhas de título, colunas extras, Latin-1/UTF-8, aspas, CRLF) tem de dar exatamente o mesmo resultado.

## Resultados — ponto do imóvel conferido (n = 5.384)

| Perfil (verdade) | Compatível | Verificar | Inconclusivo | Divergente | Sem dados |
|---|---|---|---|---|---|
| Mora no endereço | 91,3% | 5,9% | 2,7% | 0,0% | 0,1% |
| Trabalha à noite | 93,1% | 6,6% | 0,2% | 0,0% | 0,2% |
| Viaja às vezes | 89,6% | 2,8% | 7,0% | 0,0% | 0,5% |
| Estacionamento não declarado | 8,3% | 91,5% | 0,0% | 0,0% | 0,2% |
| Estacionamento declarado | 99,0% | 0,0% | 0,7% | 0,0% | 0,3% |
| Endereço falso (longe) | 0,0% | 0,0% | 0,0% | 100,0% | 0,0% |
| Endereço falso (perto) | 0,0% | 97,7% | 1,9% | 0,3% | 0,0% |
| Dorme em dois lugares | 10,1% | 1,0% | 70,7% | 18,0% | 0,2% |
| Fraudador "astuto" (~40%) | 1,8% | 0,0% | 50,9% | 46,9% | 0,4% |

**Erros graves (intervalo de 95%):**

| | DC-1 (publicada) | DC-2 (esta versão) |
|---|---|---|
| Morador real apontado como divergente | 0,0% [0,0–0,4] | 0,0% [0,0–0,1] |
| Endereço falso aprovado como compatível | 0,7% [0,3–1,7] | 0,3% [0,1–0,7] |
| Morador real reconhecido como compatível | 81,0% [78,3–83,4] | 92,2% [91,1–93,1] |
| Arquivos sem conclusão (insuficiente) | 9,8% [8,5–11,2] | 0,1% [0,1–0,3] |
| Morador com **ponto aproximado** apontado como divergente | 18,9% | 0% (vira "sem conclusão") |

**Leitura de arquivos:** 2.000 de 2.000 variações deram o mesmo resultado (antes da correção: 388 de 500).

## O que a auditoria encontrou e foi corrigido

1. **Ignição travada** (instalação que marca sempre "ligada"): ~9% dos arquivos ficavam sem conclusão. Agora o motor detecta e usa a velocidade.
2. **Velocidade com ruído** (parado, o aparelho marca 1–6 km/h) quebrava as paradas. Limite de parado passou de 3 para 7 km/h.
3. **Saltos de GPS com o carro parado** (garagem subterrânea) partiam o pernoite. Agora um salto que volta ao lugar em até 3 posições é ignorado.
4. **GPS que demora a fixar** ao ligar o carro: a noite era descartada se o 1º ponto viesse a mais de 2 km. Limite passou para 5 km (descontando o trajeto).
5. **Condomínio grande:** garagem a 80–160 m do ponto do imóvel caía fora do raio de 100 m. Raio com garagem passou para 150 m (o falso "perto" mais próximo simulado é 300 m).
6. **Ponto aproximado** gerava falsa divergência em ~19% dos moradores e, por acaso, podia aprovar falso. Agora, com ponto aproximado, o resultado é sempre "sem conclusão".
7. **Margem estatística:** compatível só se o limite inferior do intervalo de confiança de 90% (Wilson) for ≥ 45%; divergente só se o superior for < 60%. Cortou a aprovação do fraudador "astuto" de ~7,5% para ~1,8%, ao custo de ~1,5 ponto de moradores indo para "inconclusivo".
8. **Nomes de coluna de data** ("Data e hora", "Horário GPS") não eram reconhecidos; coluna de data é agora também identificada pelos valores.

## Limites — o que esta auditoria não prova

- **A simulação mede o motor contra um modelo da realidade feito por nós.** Ela prova robustez a esses ruídos e coerência das regras, não a precisão no mundo real. Perfis reais que não modelamos podem errar mais.
- **"Dorme em dois lugares" é ambíguo por natureza**: 10% saem compatíveis e 18% divergentes. Nesses casos o veredito importa menos que o calendário, e a revisão humana é obrigatória.
- **O fraudador que dorme no endereço em boa parte das noites** não é detectável só por pernoite acima de ~60%; isso é limite do método, não do código.
- **A aba Garagem não foi auditada**: não há base rotulada (imóveis com e sem garagem conferidos) para medir acerto. As faixas dela seguem como estimativas não calibradas.

## Próximo passo recomendado: validação com casos reais

Rodar 10–20 locatários cujo endereço já foi confirmado (visita ou entrega no endereço) e, se houver, casos de fraude já comprovados. Registrar veredito × verdade. Com 20 casos, um acerto de 19/20 dá intervalo de 95% de ~76% a 99%: suficiente para detectar problema grave, não para afinar limites; afinar exige ~100 casos.
