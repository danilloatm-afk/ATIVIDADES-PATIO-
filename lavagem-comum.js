// Código usado pelas duas páginas públicas do lavador: a fila do motorista
// (fila.html) e a tela do lavador (lavagem.html).
const SUPABASE_URL = "https://jvfyqvefznkpcvjaerta.supabase.co";
const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imp2ZnlxdmVmem5rcGN2amFlcnRhIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODYyMTQ4NjgsImV4cCI6MjEwMTc5MDg2OH0.2Ef6LpZ61WM8myHBYeQGo3TuGqk5C3x36ER_sWRNPS4";
// Age sempre como anônimo, sem ler nem apagar a sessão do painel que possa
// existir neste mesmo navegador.
const db = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { persistSession: false, autoRefreshToken: false, storageKey: "op-publico" },
});

const TIPOS_VEICULO = ["Carro", "Caminhonete", "Van", "Ônibus", "Caminhão", "Moto", "Trator", "Máquina", "Outro"];
const PREFERENCIAIS = ["Ambulatório", "Cantina"];
const INTERVALO_ATUALIZACAO_MS = 30000;

const container = document.getElementById("lavagem-conteudo");

function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str ?? "";
  return div.innerHTML.replace(/"/g, "&quot;");
}

function renderErro(msg) {
  container.innerHTML = `<div class="empty-state">${escapeHtml(msg)}</div>`;
}

function normalizarPlaca(texto) {
  const t = String(texto).toUpperCase().trim().replace(/\s+/g, " ");
  return /^[A-Z]{3}[- ]?\d[A-Z0-9]\d{2}$/.test(t) ? t.replace(/[- ]/g, "") : t;
}

// "14:05" se for de hoje, senão "26/11 14:05"
function hora(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  const hm = d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  return d.toDateString() === new Date().toDateString() ? hm : `${d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })} ${hm}`;
}

function duracao(de, ate) {
  const min = Math.max(0, Math.round((new Date(ate || Date.now()) - new Date(de)) / 60000));
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)}h${String(min % 60).padStart(2, "0")}`;
}

function seloPreferencial(preferencial) {
  return preferencial ? `<span class="badge prio-alta">Preferencial · ${escapeHtml(preferencial)}</span>` : "";
}

// Formulário para colocar um veículo na fila (motorista ou lavador).
function camposVeiculo() {
  return `
    <label>
      Placa ou prefixo
      <input type="text" id="vei-placa" autocomplete="off" autocapitalize="characters" maxlength="30" placeholder="Ex.: ABC1D23 ou TT-031" required>
    </label>
    <label>
      Tipo de veículo
      <select id="vei-tipo" required>
        <option value="" selected disabled>Selecione</option>
        ${TIPOS_VEICULO.map((t) => `<option value="${t}">${t}</option>`).join("")}
      </select>
    </label>
    <label>
      Motorista
      <input type="text" id="vei-motorista" autocomplete="name" maxlength="45" required>
    </label>
    <label>
      Setor
      <input type="text" id="vei-setor" maxlength="30" required>
    </label>
    <label>
      Veículo preferencial?
      <select id="vei-preferencial">
        <option value="">Não</option>
        ${PREFERENCIAIS.map((p) => `<option value="${p}">Sim, ${p}</option>`).join("")}
      </select>
    </label>
    <label>
      WhatsApp do motorista com DDD, para avisar quando ficar pronto (opcional)
      <input type="tel" id="vei-telefone" inputmode="tel" autocomplete="tel" maxlength="20" placeholder="Ex.: 61 99999-8888">
    </label>`;
}

// Lê o formulário e chama a função de entrada na fila.
async function entrarNaFila(token) {
  const valor = (id) => document.getElementById(id).value.trim();
  const placa = normalizarPlaca(valor("vei-placa"));
  // Os dois vão juntos na coluna "solicitante" como "Motorista · Setor"; o
  // painel separa pelo " · ", por isso esse sinal é retirado do que for digitado.
  const motorista = valor("vei-motorista").replace(/·/g, "-");
  const setor = valor("vei-setor").replace(/·/g, "-");
  if (!placa || !valor("vei-tipo") || !motorista || !setor) throw new Error("Preencha placa, tipo, motorista e setor.");
  const telefone = valor("vei-telefone").replace(/\D/g, "");
  if (telefone && !/^(55)?\d{10,11}$/.test(telefone)) throw new Error("WhatsApp inválido: informe o DDD e o número.");
  const dados = {
    p_token: token,
    p_placa: placa,
    p_tipo: valor("vei-tipo"),
    p_solicitante: `${motorista} · ${setor}`,
    p_preferencial: valor("vei-preferencial"),
  };
  let { data, error } = await db.rpc("op_fila_entrar", telefone ? { ...dados, p_telefone: telefone } : dados);
  // SQL do aviso ainda não rodado: entra na fila sem o telefone.
  if (error && error.code === "PGRST202" && telefone) ({ data, error } = await db.rpc("op_fila_entrar", dados));
  if (error) throw new Error(error.message);
  return data;
}
