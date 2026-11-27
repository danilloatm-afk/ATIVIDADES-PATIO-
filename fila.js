// Página do motorista (QR code): registra a chegada, entra na fila e
// acompanha a própria vez.
const token = new URLSearchParams(location.search).get("f") || "";
const LS_ITEM = `op_fila_item_${token}`;
let item = null;
try {
  item = localStorage.getItem(LS_ITEM);
} catch {}

function guardarItem(valor) {
  item = valor;
  try {
    if (valor) localStorage.setItem(LS_ITEM, valor);
    else localStorage.removeItem(LS_ITEM);
  } catch {}
}

// ---------- aviso de lavagem concluída (com a página aberta) ----------
let audio = null;

// O celular só libera som depois de um toque na página.
function liberarSom() {
  try {
    audio = audio || new (window.AudioContext || window.webkitAudioContext)();
    if (audio.state === "suspended") audio.resume();
  } catch {}
}
document.addEventListener("pointerdown", liberarSom);

function apitar() {
  if (!audio) return;
  [0, 0.45, 0.9].forEach((inicio) => {
    const nota = audio.createOscillator();
    const volume = audio.createGain();
    nota.frequency.value = 880;
    volume.gain.value = 0.3;
    nota.connect(volume).connect(audio.destination);
    nota.start(audio.currentTime + inicio);
    nota.stop(audio.currentTime + inicio + 0.3);
  });
}

// Toca uma única vez por veículo.
function alertarConclusao() {
  const chave = `op_fila_avisado_${item}`;
  try {
    if (localStorage.getItem(chave)) return;
    localStorage.setItem(chave, "1");
  } catch {}
  apitar();
  navigator.vibrate?.([400, 200, 400, 200, 400]);
}

function montarPagina(setor) {
  document.title = `Fila · ${setor}`;
  container.innerHTML = `
    <h2>${escapeHtml(setor)}</h2>
    <div id="fila-minha"></div>
    <form id="form-fila" class="form-card hidden" style="padding:0; border:none;">
      <p class="muted">Chegou? Preencha para registrar o horário de chegada e entrar na fila.</p>
      ${camposVeiculo()}
      <button type="submit" class="btn primary">Cheguei: entrar na fila</button>
      <p id="fila-feedback" class="feedback"></p>
    </form>
    <h3>Fila agora</h3>
    <p class="muted">Veículos preferenciais (ambulatório e cantina) passam à frente. Atualiza sozinho.</p>
    <div id="fila-lista"></div>
  `;
  document.getElementById("vei-placa").addEventListener("change", (e) => (e.target.value = normalizarPlaca(e.target.value)));
  document.getElementById("form-fila").addEventListener("submit", async (e) => {
    e.preventDefault();
    const feedback = document.getElementById("fila-feedback");
    const botao = e.target.querySelector("button[type=submit]");
    botao.disabled = true;
    feedback.className = "feedback";
    feedback.textContent = "Registrando...";
    try {
      const data = await entrarNaFila(token);
      guardarItem(data.item);
      feedback.textContent = "";
      e.target.reset();
      await atualizar();
      window.scrollTo(0, 0);
    } catch (err) {
      feedback.textContent = err.message;
      feedback.className = "feedback error";
    } finally {
      botao.disabled = false;
    }
  });
}

function renderMinhaVez(estado) {
  const area = document.getElementById("fila-minha");
  const meu = estado.meu;
  const form = document.getElementById("form-fila");
  if (!meu || meu.status === "cancelada") {
    if (item) guardarItem(null);
    area.innerHTML = "";
    form.classList.remove("hidden");
    return;
  }
  form.classList.add("hidden");
  let destaque = "";
  let botao = "";
  if (meu.status === "fila") {
    const eu = estado.fila.find((f) => f.placa === meu.placa);
    destaque = eu
      ? `<strong class="fila-posicao">${eu.posicao}º</strong> da fila`
      : "Seu registro é antigo e saiu da fila. Fale com o lavador.";
    botao = '<button type="button" id="btn-sair-fila" class="link-btn danger">sair da fila</button>';
  } else if (meu.status === "lavando") {
    destaque = `Seu veículo está <strong>sendo lavado</strong> desde ${hora(meu.inicio_em)}.`;
  } else {
    destaque = `✅ Lavagem <strong>concluída</strong> às ${hora(meu.fim_em)}. Pode retirar o veículo.`;
    botao = '<button type="button" id="btn-novo-veiculo" class="btn secondary">Registrar outra chegada</button>';
  }
  const pronto = meu.status === "concluida";
  const dica = pronto ? "" : '<div class="muted">Deixe esta página aberta: ela apita quando o veículo ficar pronto.</div>';
  area.innerHTML = `
    <div class="fila-destaque ${pronto ? "pronto" : ""}">
      <div><strong>${escapeHtml(meu.placa)}</strong> · chegada ${hora(meu.chegada_em)}</div>
      <div>${destaque}</div>
      ${dica}
      ${botao}
    </div>`;
  document.title = pronto ? `✅ Pronto: ${meu.placa}` : `Fila · ${estado.setor}`;
  if (pronto) alertarConclusao();

  document.getElementById("btn-novo-veiculo")?.addEventListener("click", () => {
    guardarItem(null);
    atualizar();
  });
  document.getElementById("btn-sair-fila")?.addEventListener("click", async () => {
    if (!confirm("Sair da fila? Você perde a sua vez.")) return;
    const { error } = await db.rpc("op_fila_sair", { p_token: token, p_item: item });
    if (error) alert(error.message);
    else guardarItem(null);
    atualizar();
  });
}

function renderFila(estado) {
  const lavando = estado.lavando.map((l) => `<li>🚿 <strong>${escapeHtml(l.placa)}</strong> <span class="muted">lavando desde ${hora(l.inicio_em)}</span></li>`);
  const fila = estado.fila.map(
    (f) => `<li>${f.posicao}º <strong>${escapeHtml(f.placa)}</strong> <span class="muted">chegou ${hora(f.chegada_em)}</span> ${seloPreferencial(f.preferencial)}</li>`
  );
  const todos = [...lavando, ...fila];
  document.getElementById("fila-lista").innerHTML = todos.length
    ? `<ul class="fila-lista">${todos.join("")}</ul>`
    : '<p class="muted">Ninguém na fila agora.</p>';
}

async function buscarEstado() {
  const { data, error } = await db.rpc("op_fila_estado", { p_token: token, p_item: item });
  if (error) throw new Error(error.message);
  return data;
}

async function atualizar() {
  try {
    const estado = await buscarEstado();
    if (!estado) return;
    renderMinhaVez(estado);
    renderFila(estado);
  } catch (e) {
    console.warn("Não foi possível atualizar a fila:", e.message);
  }
}

(async function init() {
  if (!token) return renderErro("Link inválido: leia o QR code do lavador.");
  try {
    const estado = await buscarEstado();
    if (!estado) return renderErro("Link inválido. Leia o QR code do lavador novamente.");
    montarPagina(estado.setor);
    renderMinhaVez(estado);
    renderFila(estado);
    // Com a tela escondida só consulta quem está esperando a própria vez, para
    // o aviso poder tocar; os demais economizam internet.
    setInterval(() => (!document.hidden || item) && atualizar(), INTERVALO_ATUALIZACAO_MS);
    document.addEventListener("visibilitychange", () => !document.hidden && atualizar());
  } catch (e) {
    renderErro("Erro ao carregar: " + e.message);
  }
})();
