import { boot } from './stable-app.ts';

const appRoot = document.getElementById('app');
if (!appRoot) {
  throw new Error('index.html must contain an element with id "app".');
}
void boot(appRoot);
