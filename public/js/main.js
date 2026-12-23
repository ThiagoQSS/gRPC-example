import { Audio } from './audio.js';
import { Game } from './game.js';
import { TEAMS } from './themes.js';

const $ = (selector) => document.querySelector(selector);
const store = sessionStorage; // por aba: duas abas são dois jogadores

const audio = new Audio();
let socket;
let pendingAction = null;
let hosting = null;
let graceTimer = null;

// ------------------------------------------------------------------ Conexão

function send(message) {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
}

function connect() {
  socket = new WebSocket(`ws://${location.host}/ws`);
  socket.onopen = () => {
    const saved = JSON.parse(store.getItem('session') ?? 'null');
    if (saved) {
      hosting = saved.hosting ?? null;
      send({ type: 'resume', ...saved });
    }
    problem('');
  };
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    RECEIVE[message.type]?.(message);
  };
  socket.onclose = () => {
    busy(false);
    const guest = document.body.dataset.role === 'guest';
    if (document.body.dataset.screen !== 'menu') toast(guest ? 'Sem contato com quem criou a partida. Reconectando…' : 'O programa do jogo foi fechado nesta máquina', true);
    else problem(guest ? 'Quem criou a partida fechou o jogo.' : 'O programa do jogo foi fechado. Abra-o de novo para jogar.');
    setTimeout(connect, 1500);
  };
}

const RECEIVE = {
  hello({ role }) {
    document.body.dataset.role = role;
  },
  session({ address, token, playerIndex, hosting: host }) {
    hosting = host ?? hosting;
    store.setItem('session', JSON.stringify({ address, token, playerIndex, hosting }));
  },
  event({ event }) {
    if (document.body.dataset.screen === 'menu') enterGame();
    game.receive(event);
  },
  ping({ ms }) {
    $('#ping').hidden = false;
    $('#ping').textContent = ms < 1 ? '< 1 ms' : `${Math.round(ms)} ms`;
  },
  status({ status }) {
    if (status === 'reconnecting') toast('Conexão perdida. Reconectando…', true);
    else toast('');
  },
  closed({ message }) {
    toMenu();
    problem(message);
  },
  left: () => toMenu(),
  error({ action, message }) {
    if (action === 'fire') {
      game.fireRejected();
      toast(message);
    } else if (['host', 'join', 'resume'].includes(action)) {
      toMenu();
      problem(message);
    } else toast(message);
  },
};

// ------------------------------------------------------------------ Telas

function enterGame() {
  document.body.dataset.screen = 'game';
  document.activeElement?.blur();
  busy(false);
  $('#hud').hidden = $('#quit').hidden = false;
}

function toMenu() {
  store.removeItem('session');
  hosting = null;
  document.body.dataset.screen = 'menu';
  document.body.classList.remove('aiming');
  for (const id of ['#hud', '#quit', '#lobby', '#result', '#hint', '#ping']) $(id).hidden = true;
  $('#banner').replaceChildren();
  toast('');
  busy(false);
  game.showcase();
}

function busy(on) {
  pendingAction = on;
  for (const button of document.querySelectorAll('#play button')) button.disabled = on;
}

function problem(text) {
  $('#problem').textContent = text;
}

let toastTimer;
function toast(text, sticky = false) {
  clearTimeout(toastTimer);
  const node = $('#toast');
  if (text) node.textContent = text;
  node.classList.toggle('on', Boolean(text));
  if (text && !sticky) toastTimer = setTimeout(() => node.classList.remove('on'), 2800);
}

function banner(text, playerIndex) {
  const span = document.createElement('span');
  span.textContent = text;
  span.style.setProperty('--team', TEAMS[playerIndex].main);
  $('#banner').replaceChildren(span);
}

// ------------------------------------------------------------------ HUD

const ui = {
  state(state) {
    for (const index of [0, 1]) {
      const box = $(`.player[data-player='${index}']`);
      const player = state.tanks.find((t) => t.playerIndex === index);
      box.style.visibility = player ? '' : 'hidden';
      if (!player) continue;
      box.classList.toggle('active', state.phase !== 'PHASE_AIMING' || state.turnPlayer === index);
      box.querySelector('.name').textContent = player.name;
      const tags = [];
      if (index === state.yourIndex) tags.push('você');
      if (player.wins) tags.push(player.wins === 1 ? '1 vitória' : `${player.wins} vitórias`);
      box.querySelector('.tag').textContent = tags.join(', ');
      const pips = box.querySelector('.pips');
      while (pips.children.length < state.world.maxHp) pips.append(document.createElement('i'));
      [...pips.children].forEach((pip, i) => pip.classList.toggle('lost', i >= player.hp));
      pips.setAttribute('aria-label', `${player.hp} de ${state.world.maxHp} vidas`);
    }
    this.wind(state);
    this.lobby(state);
    this.result(state);
    const playing = state.phase === 'PHASE_AIMING' || state.phase === 'PHASE_RESOLVING';
    $('.center').style.visibility = playing ? '' : 'hidden';
    $('.clock').style.setProperty('--turn', TEAMS[state.turnPlayer].main);
    $('#hint').hidden = !(state.phase === 'PHASE_AIMING' && state.turnPlayer === state.yourIndex && state.turnNumber <= 2);
  },

  wind({ wind, world }) {
    const vanes = $('.vanes');
    while (vanes.children.length < 6) vanes.append(document.createElement('i'));
    const level = Math.ceil((Math.abs(wind) / world.maxWind) * 6);
    vanes.classList.toggle('left', wind < 0);
    [...vanes.children].forEach((vane, i) => vane.classList.toggle('on', i < level));
    $('#wind .value').textContent = Math.abs(wind);
    const side = wind === 0 ? '' : wind > 0 ? ' para a direita' : ' para a esquerda';
    $('#wind').setAttribute('aria-label', `Vento ${Math.abs(wind)}${side}`);
  },

  lobby(state) {
    const waiting = state.phase === 'PHASE_WAITING';
    $('#lobby').hidden = !waiting;
    if (!waiting) return;
    $('#invite').hidden = !hosting?.guestPort;
    if (!hosting?.guestPort) return;
    const list = hosting.addresses.length ? hosting.addresses : ['127.0.0.1'];
    $('#addresses').replaceChildren(...list.slice(0, 3).map((ip) => {
      const link = `http://${ip}:${hosting.guestPort}`;
      const button = document.createElement('button');
      const hint = document.createElement('span');
      hint.textContent = 'Copiar';
      button.append(link, hint);
      button.onclick = async () => {
        try {
          await navigator.clipboard.writeText(link);
          hint.textContent = 'Copiado';
        } catch {
          hint.textContent = 'Copie à mão';
        }
      };
      const item = document.createElement('li');
      item.append(button);
      return item;
    }));
    $('#direct').textContent = `Quem tem o programa também pode entrar pelo endereço ${list[0]}:${hosting.port}.`;
  },

  result(state) {
    const over = state.phase === 'PHASE_FINISHED' && state.result;
    clearTimeout(this.resultTimer);
    if (!over) return void ($('#result').hidden = true);
    const card = $('#result');
    const { draw, winnerIndex, forfeit } = state.result;
    const won = !draw && winnerIndex === state.yourIndex;
    const wins = (i) => state.tanks.find((t) => t.playerIndex === i)?.wins ?? 0;
    const me = state.tanks.find((t) => t.playerIndex === state.yourIndex);
    const foe = state.tanks.find((t) => t.playerIndex !== state.yourIndex);
    card.style.setProperty('--team', draw ? 'var(--sun)' : TEAMS[winnerIndex].main);
    card.querySelector('h2').textContent = draw ? 'Empate' : won ? 'Vitória!' : 'Derrota';
    card.querySelector('.detail').textContent = forfeit
      ? 'O adversário deixou a partida.'
      : draw ? 'Os dois tanks foram destruídos no mesmo tiro.'
        : won ? 'O tank adversário virou sucata.' : 'Seu tank virou sucata.';
    const [a, b] = [0, 1].map((i) => Object.assign(document.createElement('span'), { textContent: wins(i) }));
    card.querySelector('.score').replaceChildren(a, document.createElement('i'), b);
    $('#again').textContent = foe ? 'Revanche' : 'Esperar outro adversário';
    $('#again').disabled = Boolean(me?.wantsRematch);
    $('#votes').textContent = me?.wantsRematch ? 'Esperando o adversário aceitar…'
      : foe?.wantsRematch ? `${foe.name} quer revanche` : '';
    // Deixa a explosão final aparecer antes de cobrir a tela.
    if (card.hidden) this.resultTimer = setTimeout(() => { card.hidden = false; }, forfeit ? 0 : 500);
  },

  turn({ mine, first, timedOut, player }) {
    if (timedOut) toast(mine ? 'O adversário perdeu a vez por tempo' : 'Tempo esgotado: você perdeu a vez');
    banner(mine ? (first ? 'Você começa' : 'Sua vez') : `Vez de ${player.name}`, player.playerIndex);
  },

  presence({ connected, graceMs, mine, playerIndex }) {
    if (mine) return;
    clearInterval(graceTimer);
    if (connected) return toast('');
    const name = game.playerState(playerIndex)?.name ?? 'O adversário';
    const until = performance.now() + graceMs;
    const tick = () => {
      const left = Math.ceil((until - performance.now()) / 1000);
      if (left <= 0 || document.body.dataset.screen === 'menu' || game.state?.phase === 'PHASE_FINISHED') {
        clearInterval(graceTimer);
        return toast('');
      }
      toast(`${name} caiu. Esperando voltar: ${left} s`, true);
    };
    tick();
    graceTimer = setInterval(tick, 500);
  },

  toast,

  frame() {
    const { state } = game;
    document.body.classList.toggle('aiming', Boolean(game.myTurn && game.pointer.inside && game.keyboardAngle == null));
    if (!state) return;
    const left = game.timeLeft;
    const seconds = state.phase === 'PHASE_AIMING' ? String(Math.ceil(left / 1000)) : '';
    if (seconds === this.lastSeconds && state.phase !== 'PHASE_AIMING') return;
    this.lastSeconds = seconds;
    if ($('#seconds').textContent !== seconds) $('#seconds').textContent = seconds;
    $('#ring').style.opacity = left > 0 ? 1 : 0;
    $('#ring').style.strokeDashoffset = 100 - (left / state.world.turnMs) * 100;
    $('.clock').classList.toggle('hurry', left > 0 && left <= 6000);
  },
};

const game = new Game({ canvas: $('#stage'), audio, send, ui });
// Acesso pelo console para inspecionar. Não dá vantagem: quem manda é o servidor.
window.tanks = game;

// ------------------------------------------------------------------ Controles

const nameInput = $('#name');
nameInput.value = localStorage.getItem('name') ?? '';
$('#address').value = localStorage.getItem('address') ?? '';

$('#play').addEventListener('submit', (event) => {
  event.preventDefault();
  if (pendingAction) return;
  audio.unlock();
  const name = nameInput.value.trim();
  const address = $('#address').value.trim();
  // Enter no campo de endereço significa entrar, não criar.
  const guest = document.body.dataset.role === 'guest';
  const action = guest ? 'guest' : document.activeElement === $('#address') ? 'join' : event.submitter?.value ?? 'host';
  localStorage.setItem('name', name);
  problem('');
  if (action === 'guest') {
    send({ type: 'join', name });
  } else if (action === 'join') {
    if (!address) {
      problem('Digite o endereço mostrado na tela de quem criou a partida.');
      return $('#address').focus();
    }
    localStorage.setItem('address', address);
    send({ type: 'join', name, address });
  } else {
    send({ type: 'host', name, bot: action === 'bot' });
  }
  busy(true);
});

$('#again').addEventListener('click', () => {
  $('#again').disabled = true;
  send({ type: 'rematch' });
});
$('#quit').addEventListener('click', () => send({ type: 'leave' }));

const showMute = (muted) => { $('#mute').textContent = muted ? 'Ligar som' : 'Desligar som'; };
showMute(audio.muted);
$('#mute').addEventListener('click', () => {
  audio.unlock();
  showMute(audio.toggle());
  $('#mute').blur();
});

game.showcase();
connect();
