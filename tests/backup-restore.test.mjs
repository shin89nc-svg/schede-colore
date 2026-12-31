import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createContext, runInContext } from 'node:vm';

const html = readFileSync(new URL('../schede-colore/index.html', import.meta.url), 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/)?.[1];
assert.ok(script, 'Lo script dell’app deve essere presente in index.html');

function creaArchivio(clienti = []) {
  const schede = new Map(clienti.map(cliente => [cliente.id, structuredClone(cliente)]));
  const messaggio = {};
  const context = createContext({
    document: {
      querySelector: selettore => selettore === '#msg' ? messaggio : { addEventListener() {} },
    },
    window: { addEventListener() {} },
    // L’avvio resta in attesa di IndexedDB. Il test inizializza l’archivio.
    indexedDB: { open: () => ({}) },
    location: { hash: '' },
    confirm: () => true,
    clientiIniziali: structuredClone(clienti),
    scrivi: cliente => schede.set(cliente.id, structuredClone(cliente)),
  });
  runInContext(script, context, { filename: 'schede-colore/index.html' });
  runInContext(`
    clienti = clientiIniziali;
    db = {
      transaction() {
        const transazione = {
          objectStore() {
            return {
              put(cliente) {
                scrivi(cliente);
                Promise.resolve().then(() => transazione.oncomplete());
                return {};
              },
            };
          },
        };
        return transazione;
      },
    };
  `, context);

  return {
    schede,
    async ripristina(clienti) {
      // Usa lo stesso formato JSON dell’esportazione dell’app.
      context.file = { text: async () => JSON.stringify({ app: 'schede-colore', versione: 1, clienti }) };
      await runInContext('importBackup(file)', context);
      assert.match(messaggio.textContent, /^Fatto/);
    },
  };
}

test('il ripristino deduplica le visite di una nuova cliente', async () => {
  const archivio = creaArchivio();
  const prima = { id: 'visita-1', data: '2026-07-01', colore: '6.3' };
  const seconda = { id: 'visita-2', data: '2026-07-02', colore: '7.0' };
  const backup = [{
    id: 'cliente-1',
    nome: 'Ada',
    visite: [prima, { ...prima, colore: '4.0' }, seconda],
  }];

  await archivio.ripristina(backup);
  assert.deepEqual(archivio.schede.get('cliente-1').visite, [prima, seconda]);
});

test('la reimportazione conserva la visita locale e aggiunge ogni nuova visita una volta sola', async () => {
  const locale = { id: 'visita-1', data: '2026-07-01', colore: '6.3' };
  const nuova = { id: 'visita-2', data: '2026-07-02', colore: '7.0' };
  const archivio = creaArchivio([{ id: 'cliente-1', nome: 'Ada', visite: [locale] }]);
  const backup = [{
    id: 'cliente-1',
    nome: 'Ada',
    visite: [{ ...locale, colore: '5.0' }, nuova, { ...nuova, colore: '4.0' }],
  }];

  await archivio.ripristina(backup);
  assert.deepEqual(archivio.schede.get('cliente-1').visite, [locale, nuova]);

  await archivio.ripristina(backup);
  assert.deepEqual(archivio.schede.get('cliente-1').visite, [locale, nuova]);
});
