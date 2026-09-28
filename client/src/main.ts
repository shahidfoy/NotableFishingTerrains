import './ui/styles.css';
import { Game } from './core/Game';
import { initTelegram } from './telegram';

initTelegram();
const app = document.getElementById('app')!;
new Game(app).start().catch((err) => {
  console.error(err);
  const l = document.getElementById('loading');
  if (l) l.innerHTML = `<div class="logo">Oops</div><p>${String(err?.message ?? err)}</p>`;
});
