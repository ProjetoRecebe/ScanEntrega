# ScanEntrega

Aplicação PWA de captura de campo. O app fica em `pwa/`; as fotos aprovadas são
mantidas no IndexedDB enquanto aguardam envio.

## Teste local

1. Sirva a pasta `pwa/`:

   ```sh
   python3 -m http.server 8080 --directory pwa
   ```

2. Abra <http://localhost:8080> em Chrome ou Safari. Entre com uma conta demo:
   `ana@demo.scanentrega` / `1234` (Recife e Olinda) ou
   `carlos@demo.scanentrega` / `1234` (São Paulo).
3. Escolha um condomínio e valide a localização. **GPS do aparelho** solicita
   a permissão do navegador e compara a posição com um ponto e raio fictícios;
   os modos **Simular** permitem testar aprovação, local fora da área e baixa
   precisão sem estar perto desses endereços.
4. Após a validação, toque em **Iniciar captura** para abrir a câmera em tela
   cheia. Ela não é iniciada ao carregar o app e é desligada ao encerrar a
   captura, sair do app ou mudar de condomínio. A localização é conferida
   novamente a cada foto. Cada foto é enviada assim que é tirada, e o resultado
   aparece sobre a câmera; **Enviar** só aparece quando há fotos esperando na
   fila, para retomá-las manualmente. Uma foto tremida ou fora de foco é
   recusada com aviso; se a seguinte também sair tremida, ela é aceita, para um
   alarme falso não travar a captura. Ao tocar em **Encerrar captura**, a
   conferência abre sozinha na primeira foto que precisar dela, ou assim que
   chegar a leitura das fotos ainda em envio. Os metadados
   recebidos (incluindo os dados demo de funcionário e localização) aparecem no
   console do navegador.
5. Para testar a fila offline, desligue a rede pelo DevTools ou coloque o
   dispositivo em modo avião, capture fotos e recarregue o app. Entre
   novamente; as miniaturas e seus metadados continuam na fila e o envio é
   retomado quando a conexão voltar.
6. Para testar em um celular fora de `localhost`, use um túnel HTTPS; câmera e
   GPS do aparelho precisam de contexto seguro. Os ícones da PWA usam uma arte
   estilizada de celular e pacote; substitua-a pela marca oficial antes da
   publicação, se necessário.
7. Para exercitar o endpoint Node em vez do mock embutido, inicie
   `node tools/mock-api.mjs` em outro terminal e altere temporariamente
   `API_URL` em `pwa/js/config.js` para
   `http://localhost:3001/api/photos`. O mock imprime os metadados no terminal,
   descarta os bytes e permite por padrão a origem `http://localhost:8080`.

## Configuração da API

### RecebeAPI

- Defina `API_URL` em `pwa/js/config.js` como o endpoint de envio da RecebeAPI,
  por exemplo `https://api.exemplo.com.br/v1/encomendas`. As demais rotas
  (`/v1/processamentos`, `/v1/unidades`) são derivadas desse endereço.
- **Chave do aparelho.** Com uma API real, aparece o painel **Chave do aparelho**
  depois do login. Cole nele a chave do perfil `pwa` emitida pelo operador da
  RecebeAPI para este aparelho (`recebeapi.admin emitir-chave --perfil pwa`).
  Ela fica no `localStorage` deste navegador e vai em `Authorization: Bearer`.
  A chave vence em 90 dias e pode ser revogada; uma chave ausente, inválida ou
  vencida pausa a fila e abre o painel. Quem tem acesso ao aparelho pode copiar
  a chave: use uma por aparelho e revogue a de um aparelho perdido.
- **Idempotência.** Cada foto recebe na captura um UUID que vai em
  `Idempotency-Key` em todas as tentativas. Se a resposta se perder, a API
  devolve o processamento já gravado, sem registrar outra encomenda.
- **Resultado.** A foto só sai do aparelho quando a encomenda é registrada:
  - `201 registered`: encomenda registrada; a foto é removida da fila.
  - `200 confirmation_required`: o cartão fica amarelo, com os motivos e a
    sugestão. Sobre a câmera aparece **Conferir agora**, que fecha a câmera e
    abre a conferência; o mesmo vale para **Conferir** no cartão. A conferência
    mostra a foto (toque para ampliar em 2× e 4×), a unidade e os moradores dela
    (`GET /v1/unidades` e `/v1/unidades/{id}/moradores`); o porteiro confirma
    ou corrige, e a PWA chama `POST /v1/processamentos/{id}/confirmacao`.
    Depois de registrar, a próxima foto a conferir abre em seguida; a
    conferência mostra quantas faltam. **Cancelar** interrompe a sequência.
    Os cartões a conferir aparecem primeiro na lista, na largura da tela.
  - `200 failed`: a etiqueta não foi lida. **Informar unidade** reenvia a
    mesma foto com `unit_id`, com uma nova chave de idempotência; o resultado
    volta a seguir as regras acima. Ou remova a foto e tire outra.
  - Uma conferência que a API recusa com `409` vira erro, exceto se a
    encomenda já estava registrada (por exemplo, por outro aparelho).
- **Resolução.** A câmera pede até 3840×2160 e a foto é tirada com
  `ImageCapture.takePhoto()` quando o navegador oferece (Chrome no Android),
  na resolução do sensor. Sem ela, usa o quadro do vídeo. A foto é reduzida a
  no máximo 4000 px no lado maior e 9 MiB (a API aceita 10 MiB e lê em até
  3000 px). Largura, altura e origem (`foto` ou `video`) vão como campos extras,
  ignorados pela API.
- **Nitidez.** Além do brilho, a PWA mede a nitidez da metade central da foto
  (variância do laplaciano, com a foto reduzida a 1000 px no lado maior). O
  limite, 400, veio do teste com um Galaxy S20 FE:
  - as fotos legíveis ficaram entre 773 e 1771;
  - uma foto tremida, sem nenhum texto lido, ficou em 328;
  - as fotos da lente de foco fixo ficaram entre 97 e 151.
- **Foco.** Vários celulares têm mais de uma câmera traseira, e o navegador pode
  abrir a ultra-angular, de foco fixo (no Galaxy S20 FE as fotos saíam com
  distância focal de 1,74 mm, e a etiqueta ficava pequena e borrada de perto).
  A PWA verifica se a câmera aberta oferece foco automático contínuo; se não,
  tenta as outras traseiras, uma de cada vez, e guarda a escolhida no aparelho.
  Com foco automático, liga o modo contínuo, e tocar na imagem foca naquele
  ponto. Sem nenhuma câmera com foco automático, avisa para manter a etiqueta a
  uns 30 cm.

### Outros servidores

- Para integrar outro backend, altere `API_URL` em `pwa/js/config.js` para o
  endpoint HTTPS que aceita `multipart/form-data`, incluindo o campo `photo`;
  `batchId` e `capturedAt` também são enviados como texto. Uma resposta `2xx`
  sem `status` igual a `confirmation_required` ou `failed` conta como sucesso.
- O login atual é apenas uma simulação local em `pwa/js/mock-workflow.js`.
  Usuários, senhas, condomínios e coordenadas são exemplos públicos; não
  autenticam nem autorizam funcionários de verdade. Antes de produção, troque
  essa camada por um provedor de identidade e validação no servidor.
- A aplicação não embute token. Por padrão usa a chave do aparelho; uma
  aplicação hospedeira pode substituí-la com `setTokenProvider()` em
  `pwa/js/config.js`. Não coloque chaves ou JWT no código-fonte, no manifest
  ou em arquivos públicos.
- O servidor precisa permitir a origem do PWA, `GET`, `POST`, `OPTIONS` e os
  headers `Authorization`, `Content-Type` e `Idempotency-Key` via CORS (na
  RecebeAPI, `RECEBEAPI_CORS_ORIGENS`). O cliente não define `Content-Type` para que o
  navegador gere o boundary multipart.
- Por padrão, `API_URL = "mock:"` usa o mock embutido no navegador
  (`pwa/js/mock-api.js`), que funciona também no GitHub Pages e registra os
  metadados no console. Para usar o mock Node (`tools/mock-api.mjs`), defina
  `API_URL = "http://localhost:3001/api/photos"`. Os dois mocks descartam as
  imagens após a resposta e não autenticam nem representam o contrato final.
- Cada foto nova inclui no IndexedDB e no envio demo o funcionário selecionado,
  condomínio, coordenadas, precisão, distância, origem e horário da validação.
  Essa informação vem do navegador e não é prova de identidade ou presença;
  em produção, o servidor deve autenticar o funcionário, verificar sua
  autorização para o condomínio e validar a localização.

## Comportamento da fila

- O envio é sequencial, com uma requisição por foto. Uma falha de rede, timeout,
  HTTP 408, 429 ou 5xx mantém a foto e interrompe a execução atual; o retry usa
  backoff exponencial limitado a 5 minutos e também pode ser retomado ao
  reconectar, reabrir o app ou tocar em Enviar.
- Respostas 4xx (exceto 401, 408 e 429) ficam como erro e não são repetidas
  automaticamente. Use **Tentar** na miniatura após corrigir a causa ou remova
  a foto. Um 401 pausa a fila até a integração de autenticação fornecer token
  válido.
- **Limpar lote** remove registros pendentes e com erro, mas não uploads em
  andamento nem fotos que aguardam conferência; essas saem uma a uma, com
  aviso de que a encomenda ainda não foi registrada. O botão Enviar conta somente fotos pendentes.
- O app exclui a foto do IndexedDB após o registro da encomenda e revoga a URL
  da miniatura. Fotos que aguardam conferência ficam no aparelho e contam no
  limite da fila.
  Navegadores controlam seus próprios caches internos; a aplicação não salva
  fotos na galeria.

## Publicação

O workflow `.github/workflows/deploy.yml` publica `pwa/` no GitHub Pages a cada
push em `main` (habilite em Settings → Pages → Source: GitHub Actions).

Publique `pwa/` em hospedagem estática com HTTPS válido. Câmera, Service Worker
e instalação exigem contexto seguro (localhost é a exceção de desenvolvimento).
Configure CORS e `API_URL` para o domínio real. Para arquivos sem hash no nome,
use cache curto ou revalidação; configure `Cache-Control: no-cache` para
`index.html` e `sw.js`. Sirva `manifest.json` como
`application/manifest+json`.

Como ponto de partida, configure também `Strict-Transport-Security`,
`X-Content-Type-Options: nosniff`, `Permissions-Policy: camera=(self)` e uma CSP
restritiva. Substitua `https://api.example.com` pela origem real da API:

```text
default-src 'self'; script-src 'self'; style-src 'self';
img-src 'self' blob: data:; media-src 'self' blob:;
connect-src 'self' https://api.example.com; worker-src 'self';
manifest-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'
```

Incremente `CACHE_NAME` em `pwa/sw.js` a cada release. Antes de produção,
valide os ícones e a instalação, o modo offline, a atualização do Service
Worker e o envio real em Android e iOS. Cada foto já leva uma chave de
idempotência estável (`Idempotency-Key`), para que uma repetição depois de
uma queda de conexão não duplique o registro.