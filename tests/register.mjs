import { registerHooks } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
const root = fileURLToPath(new URL('../', import.meta.url));
registerHooks({ resolve(specifier, context, nextResolve) {
  if (specifier === 'server-only' || specifier === 'next/server') return {url: new URL('./server-stubs.mjs', import.meta.url).href, shortCircuit:true};
  if (specifier === '@/lib/db') return {url: new URL('./database.mjs', import.meta.url).href, shortCircuit:true};
  if (specifier.startsWith('@/')) {
    const target = path.join(root, specifier.slice(2));
    return nextResolve(pathToFileURL(path.extname(target) ? target : target + '.js').href, context);
  }
  return nextResolve(specifier, context);
}});
