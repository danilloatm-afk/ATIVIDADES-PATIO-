const SUPABASE_URL = "https://jvfyqvefznkpcvjaerta.supabase.co";
const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imp2ZnlxdmVmem5rcGN2amFlcnRhIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODYyMTQ4NjgsImV4cCI6MjEwMTc5MDg2OH0.2Ef6LpZ61WM8myHBYeQGo3TuGqk5C3x36ER_sWRNPS4";
const db = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("sw.js").catch((err) => console.warn("Service worker não registrado:", err));
  });
}

// Versão do código que está rodando AGORA nesta tela. Precisa ser igual ao
// CACHE_VERSION do sw.js a cada publicação (os dois são atualizados juntos).
const VERSAO_APP = "v62";
document.getElementById("versao-app").textContent = VERSAO_APP;

// Auto-atualização: o celular costuma ficar com o app aberto/em segundo plano
// numa versão antiga e as correções nunca chegam. Compara a versão rodando com
// a publicada (sw.js sem cache); se diferir, recarrega sozinho — ou, se tem
// gravação/texto em andamento, só avisa pra não perder nada.
function mostrarBannerAtualizacao() {
  if (document.getElementById("banner-atualizacao")) return;
  const banner = document.createElement("div");
  banner.id = "banner-atualizacao";
  banner.style.cssText =
    "position:fixed;left:0;right:0;bottom:0;z-index:9999;padding:0.75rem 1rem;background:#4b3fd1;color:#fff;" +
    "display:flex;justify-content:space-between;align-items:center;gap:0.75rem;font-size:0.9rem;";
  banner.innerHTML = '<span>Nova versão disponível.</span><button type="button" style="padding:0.4rem 0.9rem;border-radius:6px;border:0;font-weight:600;">Atualizar</button>';
  banner.querySelector("button").addEventListener("click", () => location.reload());
  document.body.appendChild(banner);
}

async function verificarAtualizacao() {
  try {
    const texto = await (await fetch("sw.js", { cache: "no-store" })).text();
    const versao = texto.match(/CACHE_VERSION\s*=\s*"([^"]+)"/)?.[1];
    if (!versao || versao === VERSAO_APP) return;

    const emUso = registrosConversa.some((r) => r.emUso());
    // Só recarrega sozinho uma vez por versão nova (evita loop se algo der errado).
    let jaRecarregou = false;
    try {
      jaRecarregou = sessionStorage.getItem("recarregouPara") === versao;
    } catch {}
    if (emUso || jaRecarregou) {
      mostrarBannerAtualizacao();
      return;
    }
    try {
      sessionStorage.setItem("recarregouPara", versao);
    } catch {}
    const registros = (await navigator.serviceWorker?.getRegistrations?.()) || [];
    await Promise.all(registros.map((r) => r.update().catch(() => {})));
    location.reload();
  } catch {}
}
setTimeout(verificarAtualizacao, 2500);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") verificarAtualizacao();
});
setInterval(verificarAtualizacao, 5 * 60 * 1000);

const STATUS_LABEL = { aberto: "Aberto", andamento: "Em andamento", concluido: "Concluído" };
const PRIORIDADE_LABEL = { baixa: "Baixa", media: "Média", alta: "Alta" };

// ---------- login / permissões ----------
// Admin vê e mexe em tudo. Líder só vê/mexe no próprio setor — e isso é
// garantido de verdade pelo RLS do Supabase (política por linha), não só
// escondido na tela. meuPerfil vem da tabela op_perfis depois do login.
let sessaoAtual = null;
let meuPerfil = null;

function souAdmin() {
  return !!meuPerfil && meuPerfil.role === "admin";
}

async function carregarPerfil() {
  const { data, error } = await db.from("op_perfis").select("*").eq("user_id", sessaoAtual.user.id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error("Seu usuário ainda não tem acesso liberado. Peça para o administrador te cadastrar em Configurações → Usuários.");
  meuPerfil = data;
  if (meuPerfil.role !== "admin") {
    const { data: vinculos, error: errVinculos } = await db.from("op_perfis_setores").select("setor_id").eq("user_id", sessaoAtual.user.id);
    if (errVinculos) throw new Error(errVinculos.message);
    meuPerfil.setorIds = (vinculos || []).map((v) => v.setor_id);
  }
}

function mostrarTelaLogin() {
  document.getElementById("app-shell").classList.add("hidden");
  document.getElementById("tela-login").classList.remove("hidden");
}

function aplicarPermissoesUI() {
  const admin = souAdmin();
  document.getElementById("card-setores").classList.toggle("hidden", !admin);
  document.getElementById("card-categorias").classList.toggle("hidden", !admin);
  document.getElementById("card-usuarios").classList.toggle("hidden", !admin);
  // Líder também pode ter mais de um setor agora, então o seletor de setor
  // e o de setor do funcionário ficam sempre visíveis/ativos — só as
  // opções disponíveis mudam (RLS já limita o que cada um enxerga).
  document.getElementById("func-setor").classList.remove("hidden");
  document.getElementById("setor-select").disabled = false;
}

async function mostrarApp() {
  document.getElementById("tela-login").classList.add("hidden");
  document.getElementById("app-shell").classList.remove("hidden");
  aplicarPermissoesUI();
  await iniciarDadosApp();
}

document.getElementById("form-login").addEventListener("submit", async (e) => {
  e.preventDefault();
  const feedback = document.getElementById("login-feedback");
  feedback.textContent = "Entrando...";
  feedback.className = "feedback";
  const email = document.getElementById("login-email").value.trim();
  const senha = document.getElementById("login-senha").value;
  const { error } = await db.auth.signInWithPassword({ email, password: senha });
  if (error) {
    feedback.textContent = error.message === "Invalid login credentials" ? "Email ou senha incorretos." : "Erro: " + error.message;
    feedback.className = "feedback error";
  } else {
    feedback.textContent = "";
  }
});

document.getElementById("btn-logout").addEventListener("click", async () => {
  await db.auth.signOut();
});

db.auth.onAuthStateChange(async (_evento, sessao) => {
  sessaoAtual = sessao;
  if (sessaoAtual) {
    try {
      await carregarPerfil();
      await mostrarApp();
    } catch (e) {
      const feedback = document.getElementById("login-feedback");
      feedback.textContent = e.message;
      feedback.className = "feedback error";
      meuPerfil = null;
      await db.auth.signOut();
    }
  } else {
    meuPerfil = null;
    mostrarTelaLogin();
  }
});

// ---------- tema claro/escuro ----------
const LS_TEMA = "op_tema";

function temaEfetivoEscuro(tema) {
  if (tema === "dark") return true;
  if (tema === "light") return false;
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

function aplicarTema(tema) {
  if (tema === "light" || tema === "dark") {
    document.documentElement.setAttribute("data-theme", tema);
  } else {
    document.documentElement.removeAttribute("data-theme");
  }
  document.getElementById("btn-theme-toggle").textContent = temaEfetivoEscuro(tema) ? "☀️" : "🌙";
}

let temaAtual = localStorage.getItem(LS_TEMA) || "auto";
aplicarTema(temaAtual);

document.getElementById("btn-theme-toggle").addEventListener("click", () => {
  temaAtual = temaEfetivoEscuro(temaAtual) ? "light" : "dark";
  localStorage.setItem(LS_TEMA, temaAtual);
  aplicarTema(temaAtual);
});

// ---------- helpers ----------
// Preenche o período padrão de um filtro e o mantém em dia: com o app aberto
// de um dia (ou mês) para o outro, o campo avança sozinho. Uma data escolhida
// pela pessoa é respeitada.
function preencherPeriodoPadrao(input, valor) {
  if (!input.value || input.value === input.dataset.padrao) input.value = input.dataset.padrao = valor;
}

function comTimeout(promise, ms = 6000) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), ms)),
  ]);
}

function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str ?? "";
  return div.innerHTML;
}

function formatDate(iso) {
  if (!iso) return "";
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
}

function hojeISO() {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 10);
}

function estaAtrasada(atividade) {
  return atividade.status !== "concluido" && atividade.prazo && atividade.prazo < hojeISO();
}

function linkAvaliacao(token) {
  return new URL(`avaliar.html?t=${token}`, location.href).href;
}

function linkAvaliacaoSetor(token) {
  return new URL(`avaliar.html?s=${token}`, location.href).href;
}

function renderEstrelas(nota) {
  return "★".repeat(nota) + "☆".repeat(5 - nota);
}

function linkWhatsapp(numero, mensagem) {
  const digitos = String(numero || "").replace(/\D/g, "");
  return `https://wa.me/${digitos}?text=${encodeURIComponent(mensagem)}`;
}

// ---------- setor selecionado (isola painel/atividades por setor) ----------
const LS_SETOR_SELECIONADO = "op_setor_selecionado";
let setoresCache = [];
let setorSelecionadoId = localStorage.getItem(LS_SETOR_SELECIONADO) || "";

async function loadSetores() {
  // O RLS já filtra o que volta aqui: admin recebe todos os setores,
  // líder recebe só os que estão vinculados a ele (tabela
  // op_perfis_setores, política "leitura setores logado") — pode ser mais
  // de um.
  const { data, error } = await comTimeout(db.from("op_setores").select("*").order("ativo", { ascending: false }).order("nome"));
  if (error) throw new Error(error.message);
  setoresCache = data;

  const ativos = setoresCache.filter((s) => s.ativo);
  if (!ativos.some((s) => String(s.id) === String(setorSelecionadoId))) {
    setorSelecionadoId = ativos[0] ? String(ativos[0].id) : "";
  }
  localStorage.setItem(LS_SETOR_SELECIONADO, setorSelecionadoId);

  const sel = document.getElementById("setor-select");
  sel.innerHTML = ativos.length
    ? ativos.map((s) => `<option value="${s.id}">${escapeHtml(s.nome)}</option>`).join("")
    : '<option value="">Nenhum setor cadastrado</option>';
  sel.value = setorSelecionadoId;
  atualizarAbasDoSetor();
}

// Abas que só existem em alguns setores: Máquinas na Terraplanagem; Lavagens
// e Fotos no setor do lavador.
const ABAS_POR_SETOR = { maquinas: /terrapl/i, lavagens: /lavador/i, indicadores: /lavador/i, fotos: /lavador/i };

function atualizarAbasDoSetor() {
  const setor = setoresCache.find((s) => String(s.id) === String(setorSelecionadoId));
  for (const [aba, padrao] of Object.entries(ABAS_POR_SETOR)) {
    const botao = document.querySelector(`.tab-btn[data-tab="${aba}"]`);
    const mostrar = !!setor && padrao.test(setor.nome);
    botao.classList.toggle("hidden", !mostrar);
    // Se a aba estava aberta e o setor mudou, volta pro Painel.
    if (!mostrar && botao.classList.contains("active")) document.querySelector('.tab-btn[data-tab="painel"]').click();
  }
}

document.getElementById("setor-select").addEventListener("change", async (e) => {
  setorSelecionadoId = e.target.value;
  localStorage.setItem(LS_SETOR_SELECIONADO, setorSelecionadoId);
  atualizarAbasDoSetor();
  limparRelatorioLavagens();
  await refreshCadastros();
  loadPainel();
  if (document.getElementById("tab-atividades").classList.contains("active")) loadAtividades();
  registrosConversa.find((r) => document.getElementById(`tab-${r.aba}`).classList.contains("active"))?.carregar();
  if (document.getElementById("tab-maquinas").classList.contains("active")) loadMaquinas();
  if (document.getElementById("tab-lavagens").classList.contains("active")) loadLavagens();
  if (document.getElementById("tab-indicadores").classList.contains("active")) loadIndicadores();
  if (document.getElementById("tab-fotos").classList.contains("active")) loadFotos();
});

function renderListaSetores() {
  const ul = document.getElementById("lista-setores");
  ul.innerHTML = setoresCache
    .map(
      (s) => `
    <li class="${s.ativo ? "" : "inativo"}">
      <span>${escapeHtml(s.nome)}</span>
      <span>
        <button class="link-btn" data-id="${s.id}" data-acao="copiar-link">copiar link de avaliação</button>
        <a class="link-btn" data-id="${s.id}" data-acao="whatsapp-link" target="_blank" rel="noopener" href="${escapeHtml(
        linkWhatsapp("", `Ajude o setor ${s.nome} a melhorar! Avalie nosso atendimento: ${linkAvaliacaoSetor(s.avaliacao_token)}`)
      )}">whatsapp</a>
        <button class="link-btn" data-id="${s.id}" data-acao="toggle" data-ativo="${s.ativo ? 1 : 0}">${s.ativo ? "desativar" : "reativar"}</button>
      </span>
    </li>`
    )
    .join("");
  ul.querySelectorAll('[data-acao="toggle"]').forEach((btn) => {
    btn.addEventListener("click", async () => {
      const novoAtivo = btn.dataset.ativo !== "1";
      await db.from("op_setores").update({ ativo: novoAtivo }).eq("id", btn.dataset.id);
      await loadSetores();
      renderListaSetores();
      loadPainel();
    });
  });
  ul.querySelectorAll('[data-acao="copiar-link"]').forEach((btn) => {
    btn.addEventListener("click", async () => {
      const setor = setoresCache.find((s) => String(s.id) === String(btn.dataset.id));
      if (!setor) return;
      const link = linkAvaliacaoSetor(setor.avaliacao_token);
      try {
        await navigator.clipboard.writeText(link);
        const textoOriginal = btn.textContent;
        btn.textContent = "link copiado!";
        setTimeout(() => (btn.textContent = textoOriginal), 2000);
      } catch {
        prompt("Copie o link de avaliação do setor:", link);
      }
    });
  });
}

document.getElementById("form-setor").addEventListener("submit", async (e) => {
  e.preventDefault();
  const nome = document.getElementById("setor-nome").value.trim();
  if (!nome) return;
  const { error } = await db.from("op_setores").insert({ nome });
  if (error) return alert("Erro ao adicionar setor: " + error.message);
  document.getElementById("setor-nome").value = "";
  await loadSetores();
  renderListaSetores();
  loadPainel();
});

// ---------- tabs ----------
document.querySelectorAll(".tab-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
    document.querySelectorAll(".tab-content").forEach((c) => c.classList.remove("active"));
    btn.classList.add("active");
    document.getElementById("tab-" + btn.dataset.tab).classList.add("active");
    if (btn.dataset.tab === "painel") loadPainel();
    if (btn.dataset.tab === "atividades") loadAtividades();
    registrosConversa.find((r) => r.aba === btn.dataset.tab)?.carregar();
    if (btn.dataset.tab === "maquinas") loadMaquinas();
    if (btn.dataset.tab === "lavagens") loadLavagens();
    if (btn.dataset.tab === "indicadores") loadIndicadores();
    if (btn.dataset.tab === "fotos") loadFotos();
  });
});

// ---------- caches de cadastro ----------
let funcionariosCache = [];
let categoriasCache = [];

async function loadFuncionarios() {
  if (!setorSelecionadoId) {
    funcionariosCache = [];
    return;
  }
  const { data, error } = await comTimeout(
    db.from("op_funcionarios").select("*").eq("setor_id", setorSelecionadoId).order("ativo", { ascending: false }).order("nome")
  );
  if (error) throw new Error(error.message);
  funcionariosCache = data;
}

async function loadCategorias() {
  const { data, error } = await comTimeout(db.from("op_categorias").select("*").order("ativo", { ascending: false }).order("nome"));
  if (error) throw new Error(error.message);
  categoriasCache = data;
}

function atualizarSelectsCadastro() {
  const funcAtivos = funcionariosCache.filter((f) => f.ativo);
  const catAtivas = categoriasCache.filter((c) => c.ativo);

  const optsFunc = funcAtivos.map((f) => `<option value="${f.id}">${escapeHtml(f.nome)}</option>`).join("");
  const optsCat = catAtivas.map((c) => `<option value="${c.id}">${escapeHtml(c.nome)}</option>`).join("");

  document.getElementById("ativ-funcionario").innerHTML = optsFunc;
  document.getElementById("ativ-categoria").innerHTML = '<option value="">Sem categoria</option>' + optsCat;

  document.getElementById("fil-funcionario").innerHTML =
    '<option value="">Todos os responsáveis</option>' + funcionariosCache.map((f) => `<option value="${f.id}">${escapeHtml(f.nome)}</option>`).join("");
  document.getElementById("fil-categoria").innerHTML =
    '<option value="">Todas as categorias</option>' + categoriasCache.map((c) => `<option value="${c.id}">${escapeHtml(c.nome)}</option>`).join("");
  registrosConversa.forEach((r) => r.preencherColaboradores(optsFunc));

  // setoresCache já vem filtrado pelo RLS (admin vê todos, líder só os
  // dele), então o select do funcionário usa a mesma lista pros dois papéis.
  const ativosSetores = setoresCache.filter((s) => s.ativo);
  const optsSetor = ativosSetores.map((s) => `<option value="${s.id}">${escapeHtml(s.nome)}</option>`).join("");
  const selFuncSetor = document.getElementById("func-setor");
  selFuncSetor.innerHTML = optsSetor;
  selFuncSetor.value = setorSelecionadoId;
  if (souAdmin()) {
    document.getElementById("usu-setor").innerHTML = optsSetor;
  }
}

// ---------- QR code de avaliação do setor ----------
let linkAvaliacaoSetorAtual = "";

function atualizarCardQrSetor() {
  const card = document.getElementById("qr-avaliacao-card");
  const setor = setoresCache.find((s) => String(s.id) === String(setorSelecionadoId));
  if (!setor || !setor.avaliacao_token) {
    card.classList.add("hidden");
    return;
  }
  card.classList.remove("hidden");
  linkAvaliacaoSetorAtual = linkAvaliacaoSetor(setor.avaliacao_token);
  document.getElementById("qr-avaliacao-link").value = linkAvaliacaoSetorAtual;
  document.getElementById("qr-avaliacao-setor-nome").textContent = `Avalie o setor de ${setor.nome}`;
  const img = document.getElementById("qr-avaliacao-setor");
  img.src = `https://api.qrserver.com/v1/create-qr-code/?size=400x400&data=${encodeURIComponent(linkAvaliacaoSetorAtual)}`;
  img.alt = `QR code para avaliar o setor ${setor.nome}`;
  document.getElementById("btn-whatsapp-link-setor").href = linkWhatsapp(
    "",
    `Ajude o setor ${setor.nome} a melhorar! Avalie nosso atendimento: ${linkAvaliacaoSetorAtual}`
  );
}

document.getElementById("btn-copiar-link-setor").addEventListener("click", async () => {
  if (!linkAvaliacaoSetorAtual) return;
  const btn = document.getElementById("btn-copiar-link-setor");
  try {
    await navigator.clipboard.writeText(linkAvaliacaoSetorAtual);
    const textoOriginal = btn.textContent;
    btn.textContent = "Copiado!";
    setTimeout(() => (btn.textContent = textoOriginal), 2000);
  } catch {
    prompt("Copie o link de avaliação do setor:", linkAvaliacaoSetorAtual);
  }
});

document.getElementById("btn-imprimir-qr-setor").addEventListener("click", () => {
  document.body.classList.add("imprimir-qr-setor");
  window.print();
  document.body.classList.remove("imprimir-qr-setor");
});

document.getElementById("btn-exportar-avaliacoes-pdf").addEventListener("click", () => {
  const setor = setoresCache.find((s) => String(s.id) === String(setorSelecionadoId));
  const cabecalho = document.getElementById("imprimir-avaliacoes-cabecalho");
  cabecalho.innerHTML = `
    <h2>Avaliações do setor ${setor ? escapeHtml(setor.nome) : ""}</h2>
    <p>Gerado em ${new Date().toLocaleDateString("pt-BR")}</p>
  `;
  document.body.classList.add("imprimir-avaliacoes");
  window.print();
  document.body.classList.remove("imprimir-avaliacoes");
});

// ---------- painel ----------
async function loadPainel() {
  const cards = document.getElementById("resumo-cards");
  if (!setorSelecionadoId) {
    cards.innerHTML = '<div class="empty-state">Nenhum setor selecionado. Vá em "Configurações" para cadastrar um setor.</div>';
    document.querySelector("#tbl-atrasadas tbody").innerHTML = "";
    document.querySelector("#tbl-carga tbody").innerHTML = "";
    document.querySelector("#tbl-categoria tbody").innerHTML = "";
    document.getElementById("setor-avaliacao-resumo").innerHTML = "";
    document.querySelector("#tbl-avaliacoes-setor tbody").innerHTML = "";
    document.getElementById("qr-avaliacao-card").classList.add("hidden");
    return;
  }
  atualizarCardQrSetor();
  loadAvaliacaoSetor();
  cards.innerHTML = '<div class="empty-state">Carregando...</div>';
  try {
    const { data, error } = await comTimeout(
      db
        .from("op_atividades")
        .select("*, op_funcionarios(nome), op_categorias(nome)")
        .eq("setor_id", setorSelecionadoId)
        .order("prazo", { ascending: true })
    );
    if (error) throw new Error(error.message);

    const abertas = data.filter((a) => a.status === "aberto");
    const andamento = data.filter((a) => a.status === "andamento");
    const atrasadas = data.filter(estaAtrasada);
    const seteDiasAtras = new Date();
    seteDiasAtras.setDate(seteDiasAtras.getDate() - 7);
    const concluidasRecentes = data.filter(
      (a) => a.status === "concluido" && a.data_conclusao && new Date(a.data_conclusao) >= seteDiasAtras
    );
    const avaliadas = data.filter((a) => a.avaliacao_nota);
    const notaMedia = avaliadas.length ? avaliadas.reduce((soma, a) => soma + a.avaliacao_nota, 0) / avaliadas.length : null;

    cards.innerHTML = `
      <div class="resumo-card">
        <div class="resumo-num">${abertas.length}</div>
        <div class="resumo-label">Abertas</div>
      </div>
      <div class="resumo-card">
        <div class="resumo-num">${andamento.length}</div>
        <div class="resumo-label">Em andamento</div>
      </div>
      <div class="resumo-card atrasado">
        <div class="resumo-num">${atrasadas.length}</div>
        <div class="resumo-label">Atrasadas</div>
      </div>
      <div class="resumo-card ok">
        <div class="resumo-num">${concluidasRecentes.length}</div>
        <div class="resumo-label">Concluídas (7 dias)</div>
      </div>
      <div class="resumo-card">
        <div class="resumo-num">${notaMedia ? notaMedia.toFixed(1) + " ★" : "—"}</div>
        <div class="resumo-label">Nota média (${avaliadas.length} avalia${avaliadas.length === 1 ? "ção" : "ções"})</div>
      </div>
    `;

    const tbodyAtrasadas = document.querySelector("#tbl-atrasadas tbody");
    tbodyAtrasadas.innerHTML = atrasadas.length
      ? atrasadas
          .map(
            (a) => `
        <tr>
          <td>${escapeHtml(a.titulo)}</td>
          <td>${escapeHtml(a.op_funcionarios?.nome || "")}</td>
          <td>${escapeHtml(a.op_categorias?.nome || "—")}</td>
          <td>${renderBadgePrioridade(a.prioridade)}</td>
          <td>${formatDate(a.prazo)}</td>
          <td>${renderBadgeStatus(a.status)}</td>
        </tr>`
          )
          .join("")
      : '<tr><td colspan="6">Nenhuma atividade atrasada. 🎉</td></tr>';

    renderTabelaIndicadores("#tbl-carga tbody", data, (a) => a.op_funcionarios?.nome || "—", 7, "Nenhuma atividade registrada.");
    renderTabelaIndicadores("#tbl-categoria tbody", data, (a) => a.op_categorias?.nome || "Sem categoria", 7, "Nenhuma atividade registrada.");
  } catch (e) {
    cards.innerHTML = `<div class="empty-state">Erro ao carregar: ${e.message}</div>`;
  }
}

document.getElementById("btn-refresh-painel").addEventListener("click", loadPainel);

// Avaliação geral do setor (link fixo, diferente da avaliação por
// atividade): cada envio é uma linha em op_avaliacoes_setor, então aqui só
// resumimos média + lista de comentários recentes.
async function loadAvaliacaoSetor() {
  const resumo = document.getElementById("setor-avaliacao-resumo");
  const tbody = document.querySelector("#tbl-avaliacoes-setor tbody");
  try {
    const { data, error, count } = await comTimeout(
      db
        .from("op_avaliacoes_setor")
        .select("*", { count: "exact" })
        .eq("setor_id", setorSelecionadoId)
        .order("criado_em", { ascending: false })
        .limit(200)
    );
    if (error) throw new Error(error.message);

    const media = data.length ? data.reduce((soma, a) => soma + a.nota, 0) / data.length : null;
    const total = count ?? data.length;
    resumo.innerHTML = `
      <div class="resumo-card">
        <div class="resumo-num">${media ? media.toFixed(1) + " ★" : "—"}</div>
        <div class="resumo-label">Nota média (${total} avalia${total === 1 ? "ção" : "ções"})</div>
      </div>
    `;

    tbody.innerHTML = data.length
      ? data
          .map(
            (a) => `
        <tr>
          <td>${formatDate(a.criado_em.slice(0, 10))}</td>
          <td>${a.empresa ? escapeHtml(a.empresa) : '<span class="muted">—</span>'}</td>
          <td>${renderEstrelas(a.nota)}</td>
          <td class="comentario-cliente">${a.comentario ? escapeHtml(a.comentario) : '<span class="muted">—</span>'}</td>
          <td>${souAdmin() ? `<button class="link-btn danger" data-id="${a.id}">excluir</button>` : ""}</td>
        </tr>`
          )
          .join("")
      : '<tr><td colspan="5">Nenhuma avaliação de setor recebida ainda.</td></tr>';

    tbody.querySelectorAll(".link-btn[data-id]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (!confirm("Excluir esta avaliação de setor? Não tem como desfazer.")) return;
        await db.from("op_avaliacoes_setor").delete().eq("id", btn.dataset.id);
        loadAvaliacaoSetor();
      });
    });
  } catch (e) {
    resumo.innerHTML = `<div class="empty-state">Erro ao carregar: ${e.message}</div>`;
  }
}

// Agrupa atividades por uma chave (funcionário, categoria, ...) e renderiza
// uma tabela com contagem por status + atrasadas + total + nota média.
function renderTabelaIndicadores(seletorTbody, atividades, chaveFn, colSpan, msgVazio) {
  const grupos = {};
  atividades.forEach((a) => {
    const chave = chaveFn(a);
    grupos[chave] = grupos[chave] || { aberto: 0, andamento: 0, concluido: 0, atrasadas: 0, somaNotas: 0, qtdNotas: 0 };
    grupos[chave][a.status] = (grupos[chave][a.status] || 0) + 1;
    if (estaAtrasada(a)) grupos[chave].atrasadas++;
    if (a.avaliacao_nota) {
      grupos[chave].somaNotas += a.avaliacao_nota;
      grupos[chave].qtdNotas++;
    }
  });

  const linhas = Object.entries(grupos).sort(([, a], [, b]) => {
    const totalA = a.aberto + a.andamento + a.concluido;
    const totalB = b.aberto + b.andamento + b.concluido;
    return totalB - totalA;
  });

  const tbody = document.querySelector(seletorTbody);
  tbody.innerHTML = linhas.length
    ? linhas
        .map(([nome, c]) => {
          const total = c.aberto + c.andamento + c.concluido;
          const nota = c.qtdNotas ? (c.somaNotas / c.qtdNotas).toFixed(1) : "—";
          return `
        <tr>
          <td>${escapeHtml(nome)}</td>
          <td>${c.aberto}</td>
          <td>${c.andamento}</td>
          <td>${c.concluido}</td>
          <td class="${c.atrasadas ? "prazo-atrasado" : ""}">${c.atrasadas}</td>
          <td>${total}</td>
          <td>${nota}</td>
        </tr>`;
        })
        .join("")
    : `<tr><td colspan="${colSpan}">${msgVazio}</td></tr>`;
}

function renderBadgeStatus(status) {
  return `<span class="badge status-${status}">${STATUS_LABEL[status] || status}</span>`;
}

function renderBadgePrioridade(prioridade) {
  return `<span class="badge prio-${prioridade}">${PRIORIDADE_LABEL[prioridade] || prioridade}</span>`;
}

// ---------- nova atividade ----------
document.getElementById("ativ-data-abertura").valueAsDate = new Date();

document.getElementById("form-atividade").addEventListener("submit", async (e) => {
  e.preventDefault();
  const feedback = document.getElementById("ativ-feedback");
  feedback.textContent = "";
  feedback.className = "feedback";

  if (!setorSelecionadoId) {
    feedback.textContent = "Selecione um setor no topo da tela antes de registrar uma atividade.";
    feedback.className = "feedback error";
    return;
  }

  const funcionarioId = document.getElementById("ativ-funcionario").value;
  if (!funcionarioId) {
    feedback.textContent = "Cadastre um funcionário em Configurações antes de registrar uma atividade.";
    feedback.className = "feedback error";
    return;
  }

  const payload = {
    setor_id: Number(setorSelecionadoId),
    titulo: document.getElementById("ativ-titulo").value.trim(),
    funcionario_id: Number(funcionarioId),
    categoria_id: document.getElementById("ativ-categoria").value || null,
    prioridade: document.getElementById("ativ-prioridade").value,
    data_abertura: document.getElementById("ativ-data-abertura").value,
    prazo: document.getElementById("ativ-prazo").value || null,
    cliente_nome: document.getElementById("ativ-cliente-nome").value.trim(),
    cliente_whatsapp: document.getElementById("ativ-cliente-whatsapp").value.trim(),
    descricao: document.getElementById("ativ-descricao").value.trim(),
  };

  try {
    const { error } = await db.from("op_atividades").insert(payload);
    if (error) throw new Error(error.message);
    feedback.textContent = "Atividade registrada com sucesso!";
    feedback.className = "feedback success";
    document.getElementById("form-atividade").reset();
    document.getElementById("ativ-data-abertura").valueAsDate = new Date();
    document.getElementById("ativ-prioridade").value = "media";
  } catch (err) {
    feedback.textContent = "Erro: " + err.message;
    feedback.className = "feedback error";
  }
});

// ---------- atividades ----------
async function loadAtividades() {
  const tbody = document.querySelector("#tbl-atividades tbody");
  if (!setorSelecionadoId) {
    tbody.innerHTML = '<tr><td colspan="9">Nenhum setor selecionado.</td></tr>';
    return;
  }
  tbody.innerHTML = '<tr><td colspan="9">Carregando...</td></tr>';

  const status = document.getElementById("fil-status").value;
  const funcionarioId = document.getElementById("fil-funcionario").value;
  const categoriaId = document.getElementById("fil-categoria").value;
  const prioridade = document.getElementById("fil-prioridade").value;

  try {
    let query = db
      .from("op_atividades")
      .select("*, op_funcionarios(nome), op_categorias(nome)")
      .eq("setor_id", setorSelecionadoId)
      .order("status")
      .order("prazo", { ascending: true, nullsFirst: false });
    if (status) query = query.eq("status", status);
    if (funcionarioId) query = query.eq("funcionario_id", funcionarioId);
    if (categoriaId) query = query.eq("categoria_id", categoriaId);
    if (prioridade) query = query.eq("prioridade", prioridade);

    const { data: rows, error } = await comTimeout(query);
    if (error) throw new Error(error.message);

    if (rows.length === 0) {
      tbody.innerHTML = '<tr><td colspan="9">Nenhuma atividade encontrada.</td></tr>';
      return;
    }

    tbody.innerHTML = rows
      .map((a) => {
        const prazoClasse = estaAtrasada(a) ? "prazo-atrasado" : "";
        let acoes = "";
        if (a.status === "aberto") acoes += `<button class="link-btn" data-id="${a.id}" data-acao="iniciar">iniciar</button> `;
        if (a.status === "andamento") acoes += `<button class="link-btn" data-id="${a.id}" data-acao="concluir">concluir</button> `;
        if (a.status === "concluido") acoes += `<button class="link-btn" data-id="${a.id}" data-acao="reabrir">reabrir</button> `;
        acoes += `<button class="link-btn" data-id="${a.id}" data-acao="editar-titulo">editar</button> `;
        if (souAdmin()) acoes += `<button class="link-btn danger" data-id="${a.id}" data-acao="excluir">excluir</button>`;

        let avaliacao;
        if (a.avaliacao_respondida_em) {
          avaliacao = `<div>${renderEstrelas(a.avaliacao_nota)}</div>${
            a.avaliacao_resolveu === false ? '<div class="muted">problema não resolvido</div>' : ""
          }${a.avaliacao_comentario ? `<div class="muted comentario-cliente">"${escapeHtml(a.avaliacao_comentario)}"</div>` : ""}`;
        } else if (a.status === "concluido" && a.cliente_whatsapp) {
          avaliacao = `<a class="link-btn" target="_blank" rel="noopener" href="${escapeHtml(
            linkWhatsapp(
              a.cliente_whatsapp,
              `Olá${a.cliente_nome ? " " + a.cliente_nome : ""}! Poderia avaliar o serviço "${a.titulo}" que realizamos? ${linkAvaliacao(a.avaliacao_token)}`
            )
          )}">enviar p/ WhatsApp</a>`;
        } else if (a.status === "concluido") {
          avaliacao = '<span class="muted">sem WhatsApp do cliente</span>';
        } else {
          avaliacao = '<span class="muted">—</span>';
        }

        return `
        <tr>
          <td>
            <strong>${escapeHtml(a.titulo)}</strong>
            ${a.descricao ? `<div class="muted">${escapeHtml(a.descricao)}</div>` : ""}
            ${a.cliente_nome ? `<div class="muted">Cliente: ${escapeHtml(a.cliente_nome)}</div>` : ""}
          </td>
          <td>${escapeHtml(a.op_funcionarios?.nome || "")}</td>
          <td>${escapeHtml(a.op_categorias?.nome || "—")}</td>
          <td>${renderBadgePrioridade(a.prioridade)}</td>
          <td>${formatDate(a.data_abertura)}</td>
          <td class="${prazoClasse}">${formatDate(a.prazo) || "—"}</td>
          <td>${renderBadgeStatus(a.status)}</td>
          <td>${avaliacao}</td>
          <td class="acoes">${acoes}</td>
        </tr>`;
      })
      .join("");

    tbody.querySelectorAll(".link-btn[data-acao]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = btn.dataset.id;
        const acao = btn.dataset.acao;
        if (acao === "excluir") {
          if (!confirm("Excluir esta atividade?")) return;
          await db.from("op_atividades").delete().eq("id", id);
        } else if (acao === "iniciar") {
          await db.from("op_atividades").update({ status: "andamento" }).eq("id", id);
        } else if (acao === "concluir") {
          await db.from("op_atividades").update({ status: "concluido", data_conclusao: new Date().toISOString() }).eq("id", id);
        } else if (acao === "reabrir") {
          await db.from("op_atividades").update({ status: "aberto", data_conclusao: null }).eq("id", id);
        } else if (acao === "editar-titulo") {
          const atividade = rows.find((a) => String(a.id) === String(id));
          if (!atividade) return;

          const novoTitulo = prompt("Novo título:", atividade.titulo);
          if (novoTitulo === null) return;
          const tituloLimpo = novoTitulo.trim();

          const novoPrazoTexto = prompt("Novo prazo (dd/mm/aaaa, deixe vazio pra remover):", formatDate(atividade.prazo));
          if (novoPrazoTexto === null) return;
          const prazoLimpo = novoPrazoTexto.trim();

          const payload = {};
          if (tituloLimpo && tituloLimpo !== atividade.titulo) payload.titulo = tituloLimpo;

          if (prazoLimpo === "") {
            if (atividade.prazo !== null) payload.prazo = null;
          } else {
            const partes = prazoLimpo.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
            if (!partes) return alert("Prazo inválido. Use o formato dd/mm/aaaa.");
            const [, d, m, y] = partes;
            const prazoIso = `${y}-${m}-${d}`;
            if (prazoIso !== atividade.prazo) payload.prazo = prazoIso;
          }

          if (Object.keys(payload).length === 0) return;
          const { error } = await db.from("op_atividades").update(payload).eq("id", id);
          if (error) return alert("Erro ao editar atividade: " + error.message);
        }
        loadAtividades();
      });
    });
  } catch (e) {
    tbody.innerHTML = `<tr><td colspan="9">Erro: ${e.message}</td></tr>`;
  }
}

document.getElementById("btn-filtrar-atividades").addEventListener("click", loadAtividades);

// ---------- registros de conversa com áudio (Alinhamentos e Feedback) ----------
// Gravação segmentada: reuniões longas (1h30+) estouram o tempo que a
// Vercel dá pra função de transcrição rodar, mesmo com o arquivo dentro do
// limite de tamanho. A gravação ao vivo é cortada sozinha a cada
// DURACAO_SEGMENTO_MS, gerando vários arquivos pequenos nos bastidores (sem
// o usuário perceber nada), cada um transcrito separadamente e depois
// juntados. Só entra em jogo quando a gravação passa desse tempo — gravações
// curtas e o fluxo de "usar áudio do computador" continuam exatamente como
// antes (segmentosFinalizados fica vazio nesses casos).
// 10 min: o iPhone ignora a taxa de bits baixa e grava ~190kbps (4 min = 5,9MB),
// então 25 min passariam do limite de 25MB da IA; 10 min ficam em ~14MB.
const DURACAO_SEGMENTO_MS = 10 * 60 * 1000;
// Segmentos menores que isso são lixo (gravador parou sem capturar nada) e
// não entram na lista — evita mandar arquivo vazio/corrompido pra IA.
const TAMANHO_MINIMO_SEGMENTO_BYTES = 2000;
// O Chrome grava em audio/webm, mas o Safari/iOS não suporta webm — grava
// em audio/mp4 (ou nada, se nenhum dos dois funcionar). Fixar "webm" sempre
// quebrava no iPhone; aqui pergunta pro navegador qual formato ele
// realmente consegue gravar antes de começar.
function mimeTypeSuportadoGravacao() {
  if (!window.MediaRecorder || !MediaRecorder.isTypeSupported) return "";
  const candidatos = ["audio/mp4", "audio/webm;codecs=opus", "audio/webm", "audio/aac", "audio/ogg;codecs=opus"];
  return candidatos.find((tipo) => MediaRecorder.isTypeSupported(tipo)) || "";
}

// Taxa de bits baixa o suficiente pra voz continuar inteligível, mas que
// mantém reuniões longas dentro do limite de 25MB que o Whisper aceita por
// arquivo (uma reunião de 2h de áudio contínuo já tinha estourado isso).
const BITRATE_GRAVACAO = 24000;
const LIMITE_BYTES_AUDIO = 24 * 1024 * 1024;

// O nome do arquivo pode enganar (ex.: gravador de celular que gera um MP3
// terminado em ".mp4") e a IA recusa. O formato certo está nos primeiros bytes.
async function tipoRealDoAudio(arquivo) {
  const b = new Uint8Array(await arquivo.slice(0, 12).arrayBuffer());
  const texto = (inicio, n) => String.fromCharCode(...b.slice(inicio, inicio + n));
  if (texto(4, 4) === "ftyp") return "audio/mp4"; // mp4 e m4a
  if (texto(0, 3) === "ID3") return "audio/mpeg";
  if (b[0] === 0xff && (b[1] & 0xf6) === 0xf0) return "audio/aac";
  if (b[0] === 0xff && (b[1] & 0xe0) === 0xe0) return "audio/mpeg";
  if (texto(0, 4) === "RIFF" && texto(8, 4) === "WAVE") return "audio/wav";
  if (texto(0, 4) === "OggS") return "audio/ogg";
  if (texto(0, 4) === "fLaC") return "audio/flac";
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return "audio/webm";
  return ""; // desconhecido: fica o tipo informado pelo navegador
}

function extensaoPara(mimeType) {
  if (mimeType.includes("mpeg") || mimeType.includes("mp3")) return "mp3";
  if (mimeType.includes("wav")) return "wav";
  if (mimeType.includes("flac")) return "flac";
  if (mimeType.includes("m4a")) return "m4a";
  if (mimeType.includes("mp4")) return "mp4";
  if (mimeType.includes("ogg")) return "ogg";
  if (mimeType.includes("aac")) return "aac";
  return "webm";
}

// Compressão de recuperação: se um áudio (gravação antiga, de antes do
// BITRATE_GRAVACAO mais baixo, ou vindo de um arquivo externo) ainda estiver
// grande demais pra IA aceitar, recomprime no próprio navegador antes de
// desistir. Usa decodeAudioData (nativo do navegador) + lamejs (encoder MP3
// em JavaScript puro, sem WebAssembly) rodando numa Web Worker — diferente
// do ffmpeg.wasm, não depende de SharedArrayBuffer/crossOriginIsolated, que
// o Vercel não tem configurado aqui.
const LAMEJS_CDN_URL = "https://cdn.jsdelivr.net/npm/lamejs@1.2.1/lame.min.js";

function criarWorkerMp3() {
  const scriptWorker = `
    self.importScripts(${JSON.stringify(LAMEJS_CDN_URL)});
    self.onmessage = (e) => {
      const { pcm, sampleRate, kbps } = e.data;
      try {
        const encoder = new lamejs.Mp3Encoder(1, sampleRate, kbps);
        const tamanhoBloco = 1152;
        const blocos = [];
        let bytesTotais = 0;
        for (let i = 0; i < pcm.length; i += tamanhoBloco) {
          const bloco = encoder.encodeBuffer(pcm.subarray(i, i + tamanhoBloco));
          if (bloco.length > 0) { blocos.push(bloco); bytesTotais += bloco.length; }
        }
        const fim = encoder.flush();
        if (fim.length > 0) { blocos.push(fim); bytesTotais += fim.length; }
        const saida = new Uint8Array(bytesTotais);
        let offset = 0;
        for (const bloco of blocos) { saida.set(bloco, offset); offset += bloco.length; }
        self.postMessage({ ok: true, dados: saida }, [saida.buffer]);
      } catch (err) {
        self.postMessage({ ok: false, erro: String(err && err.message || err) });
      }
    };
  `;
  const blobUrl = URL.createObjectURL(new Blob([scriptWorker], { type: "application/javascript" }));
  const worker = new Worker(blobUrl);
  worker.addEventListener("message", () => URL.revokeObjectURL(blobUrl), { once: true });
  return worker;
}

async function comprimirAudio(blob, status) {
  if (status) status.textContent = "Lendo áudio...";
  const AudioContextClasse = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClasse) throw new Error("Navegador sem suporte a Web Audio API.");
  const audioCtx = new AudioContextClasse();
  let audioBuffer;
  try {
    audioBuffer = await audioCtx.decodeAudioData(await blob.arrayBuffer());
  } finally {
    audioCtx.close();
  }

  // Mixa pra mono (média dos canais, se houver mais de um).
  const canal0 = audioBuffer.getChannelData(0);
  const pcmFloat = new Float32Array(canal0.length);
  if (audioBuffer.numberOfChannels > 1) {
    const canal1 = audioBuffer.getChannelData(1);
    for (let i = 0; i < canal0.length; i++) pcmFloat[i] = (canal0[i] + canal1[i]) / 2;
  } else {
    pcmFloat.set(canal0);
  }
  const pcmInt16 = new Int16Array(pcmFloat.length);
  for (let i = 0; i < pcmFloat.length; i++) {
    const s = Math.max(-1, Math.min(1, pcmFloat[i]));
    pcmInt16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }

  if (status) status.textContent = "Comprimindo áudio longo — pode levar alguns minutos, não feche esta aba...";
  const worker = criarWorkerMp3();
  try {
    const resultado = await new Promise((resolve, reject) => {
      worker.onmessage = (e) => (e.data.ok ? resolve(e.data.dados) : reject(new Error(e.data.erro)));
      worker.onerror = (e) => reject(new Error(e.message || "Erro na compressão."));
      worker.postMessage({ pcm: pcmInt16, sampleRate: audioBuffer.sampleRate, kbps: BITRATE_GRAVACAO / 1000 }, [pcmInt16.buffer]);
    });
    return new Blob([resultado], { type: "audio/mpeg" });
  } finally {
    worker.terminate();
  }
}

function formatarTimer(segundosTotais) {
  const m = String(Math.floor(segundosTotais / 60)).padStart(2, "0");
  const s = String(segundosTotais % 60).padStart(2, "0");
  return `${m}:${s}`;
}

// Janela de edição com campo de texto grande (o prompt() do navegador só
// aceita uma linha e não serve pra editar/colar uma ata longa). Devolve
// { assunto, observacao } ao salvar, ou null se cancelar.
function abrirEditorRegistro(registro) {
  return new Promise((resolve) => {
    const dlg = document.createElement("dialog");
    dlg.style.cssText =
      "width:min(760px,94vw);max-height:94vh;padding:1rem;border-radius:12px;border:1px solid var(--border);background:var(--surface);color:var(--text);";
    dlg.innerHTML = `
      <form method="dialog" style="display:flex;flex-direction:column;gap:0.7rem;">
        <label>Assunto <input type="text" class="ed-assunto" style="width:100%;"></label>
        <label>Observação <textarea class="ed-obs" rows="18" style="width:100%;resize:vertical;"></textarea></label>
        <div style="display:flex;gap:0.5rem;justify-content:flex-end;">
          <button type="button" class="btn secondary ed-cancelar">Cancelar</button>
          <button type="button" class="btn primary ed-salvar">Salvar</button>
        </div>
      </form>`;
    const campoAssunto = dlg.querySelector(".ed-assunto");
    const campoObs = dlg.querySelector(".ed-obs");
    campoAssunto.value = registro.assunto || "";
    campoObs.value = registro.observacao || "";
    let finalizado = false;
    const finalizar = (resultado) => {
      if (finalizado) return;
      finalizado = true;
      try {
        dlg.close();
      } catch {}
      dlg.remove();
      resolve(resultado);
    };
    dlg.querySelector(".ed-cancelar").addEventListener("click", () => finalizar(null));
    dlg.querySelector(".ed-salvar").addEventListener("click", () =>
      finalizar({ assunto: campoAssunto.value, observacao: campoObs.value.trim() })
    );
    // Esc (ou qualquer outro fechamento) cancela.
    dlg.addEventListener("close", () => finalizar(null));
    document.body.appendChild(dlg);
    dlg.showModal();
  });
}

function criarRegistroConversa(cfg) {
const secao = document.getElementById(`tab-${cfg.aba}`);
const el = (nome) => secao.querySelector(`[data-el="${nome}"]`);
const bucket = () => db.storage.from(cfg.bucket);
el("data").value = hojeISO();

let mediaRecorderAlinhamento = null;
let audioChunksAlinhamento = [];
let audioBlobAlinhamento = null;
let audioPathAlinhamento = null;
let gravacaoInicioTs = null;
let gravacaoTimerInterval = null;
let mimeTypeGravacaoAtual = "";
let wakeLockGravacao = null;
let segmentosGravados = [];
let segmentosFinalizados = [];
let gravacaoSegmentadaAtiva = false;
let segmentoRestartInterval = null;

function erroAmigavel(mensagem) {
  const faltaSql = cfg.sql && /schema cache|does not exist|Bucket not found/i.test(mensagem);
  return faltaSql ? `Falta rodar o SQL ${cfg.sql} no Supabase.` : "Erro: " + mensagem;
}

// Bucket privado: um arquivo por pasta de setor e link temporário (1 hora).
function novoCaminho(extensao) {
  if (cfg.privado && !setorSelecionadoId) throw new Error("Selecione um setor no topo da tela.");
  return `${cfg.privado ? `${setorSelecionadoId}/` : ""}${crypto.randomUUID()}.${extensao}`;
}

async function urlDoAudio(caminho) {
  if (!cfg.privado) return bucket().getPublicUrl(caminho).data.publicUrl;
  const { data, error } = await bucket().createSignedUrl(caminho, 3600);
  if (error) throw new Error("Erro ao abrir o áudio: " + error.message);
  return data.signedUrl;
}

async function linksDosAudios(caminhos) {
  if (!caminhos.length) return {};
  if (!cfg.privado) return Object.fromEntries(caminhos.map((c) => [c, bucket().getPublicUrl(c).data.publicUrl]));
  const { data } = await bucket().createSignedUrls(caminhos, 3600);
  return Object.fromEntries((data || []).filter((d) => d.signedUrl).map((d) => [d.path, d.signedUrl]));
}

// Sobe um segmento de gravação (independente do fluxo de audioBlob
// / garantirAudioEnviado, que continua intocado) e devolve a URL pública.
async function enviarSegmento(blob) {
  let blobFinal = blob;
  if (blob.size > LIMITE_BYTES_AUDIO) {
    const status = el("status");
    const tamanhoOriginalMB = (blob.size / 1024 / 1024).toFixed(1);
    try {
      blobFinal = await comprimirAudio(blob, status);
    } catch (err) {
      throw new Error(`Segmento de ${tamanhoOriginalMB}MB é grande demais e a compressão falhou (${err.message}).`);
    }
    if (blobFinal.size > LIMITE_BYTES_AUDIO) {
      throw new Error(`Segmento continua grande demais mesmo após compressão (${(blobFinal.size / 1024 / 1024).toFixed(1)}MB).`);
    }
  }
  const tipoAudio = blobFinal.type || "audio/webm";
  const nomeArquivo = novoCaminho(extensaoPara(tipoAudio));
  // Envia os bytes em vez do Blob direto: Blobs de MediaRecorder no Safari/iOS
  // às vezes falham no upload com "Load failed".
  const { error: erroUpload } = await bucket().upload(nomeArquivo, await blobFinal.arrayBuffer(), { contentType: tipoAudio });
  if (erroUpload) throw new Error("Erro ao enviar segmento: " + erroUpload.message);
  return urlDoAudio(nomeArquivo);
}

// Transcreve uma gravação longa que foi dividida em vários segmentos: envia
// e transcreve cada um na sequência (só o texto bruto, sem formatar ata por
// parte — isso geraria títulos tipo "Resumo/Pontos discutidos" repetidos 4x),
// junta tudo marcado por parte, e manda pra IA formatar UMA ata única no
// final a partir do texto completo. É o processo manual (VLC + várias
// transcrições + juntar na mão) só que automático e já consolidado.
async function transcreverSegmentos(segmentos, status) {
  let transcricaoCompleta = "";
  for (let i = 0; i < segmentos.length; i++) {
    status.textContent = `Enviando parte ${i + 1} de ${segmentos.length}...`;
    let audioUrl;
    try {
      audioUrl = await enviarSegmento(segmentos[i]);
    } catch (err) {
      throw new Error(`Parte ${i + 1} (${Math.round(segmentos[i].size / 1024)}KB, ${segmentos[i].type || "tipo desconhecido"}): ${err.message}`);
    }
    status.textContent = `Transcrevendo parte ${i + 1} de ${segmentos.length} (pode levar um tempo)...`;
    const resp = await fetch("/api/transcrever", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ audioUrl, somenteTranscricao: true }),
    });
    const textoResp = await resp.text();
    let data;
    try {
      data = JSON.parse(textoResp);
    } catch {
      throw new Error(`Parte ${i + 1}: resposta inesperada do servidor (status ${resp.status}).`);
    }
    if (!resp.ok) throw new Error(`Parte ${i + 1}: ` + (data.error || "Erro ao transcrever."));
    transcricaoCompleta += (transcricaoCompleta ? "\n\n" : "") + `=== Parte ${i + 1} ===\n` + (data.transcricao || "");
  }

  status.textContent = "Gerando ata consolidada a partir de todas as partes...";
  const respAta = await fetch("/api/transcrever", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ transcricaoDireta: transcricaoCompleta, tipo: cfg.tipoIA }),
  });
  const textoRespAta = await respAta.text();
  let dataAta;
  try {
    dataAta = JSON.parse(textoRespAta);
  } catch {
    throw new Error(`Ata consolidada: resposta inesperada do servidor (status ${respAta.status}).`);
  }
  if (!respAta.ok) throw new Error("Ata consolidada: " + (dataAta.error || "Erro ao formatar."));

  const assuntoTexto = typeof dataAta.assunto === "string" ? dataAta.assunto : "";
  if (assuntoTexto && !el("assunto").value.trim()) {
    el("assunto").value = assuntoTexto;
  }
  const ataTexto = typeof dataAta.ata === "string" ? dataAta.ata : JSON.stringify(dataAta.ata, null, 2);
  const obsAtual = el("observacao").value.trim();
  el("observacao").value = obsAtual ? obsAtual + "\n\n" + ataTexto : ataTexto;
  status.textContent = "Transcrição completa (todas as partes) — revise o texto antes de salvar.";
}

function resetarGravacao() {
  audioChunksAlinhamento = [];
  audioBlobAlinhamento = null;
  audioPathAlinhamento = null;
  mimeTypeGravacaoAtual = "";
  segmentosGravados = [];
  segmentosFinalizados = [];
  gravacaoSegmentadaAtiva = false;
  clearInterval(segmentoRestartInterval);
  el("preview").classList.add("hidden");
  el("preview").src = "";
  el("transcrever").classList.add("hidden");
  el("gravar").classList.remove("hidden");
  el("parar").classList.add("hidden");
  el("status").textContent = "";
  el("timer").textContent = "00:00";
}

// Sobe audioBlobAlinhamento pro bucket op_audios (se ainda não tiver sido
// enviado) e devolve a URL pública. Usada tanto logo após a gravação quanto
// como retry dentro do botão "Transcrever com IA" caso o upload automático
// tenha falhado.
async function garantirAudioEnviado() {
  if (audioPathAlinhamento) {
    return urlDoAudio(audioPathAlinhamento);
  }
  if (!audioBlobAlinhamento) throw new Error("Nenhum áudio gravado.");
  if (audioBlobAlinhamento.size > LIMITE_BYTES_AUDIO) {
    const status = el("status");
    const tamanhoOriginalMB = (audioBlobAlinhamento.size / 1024 / 1024).toFixed(1);
    try {
      audioBlobAlinhamento = await comprimirAudio(audioBlobAlinhamento, status);
      mimeTypeGravacaoAtual = "audio/mpeg";
      const preview = el("preview");
      preview.src = URL.createObjectURL(audioBlobAlinhamento);
    } catch (err) {
      throw new Error(
        `Áudio de ${tamanhoOriginalMB}MB é grande demais e a compressão automática falhou (${err.message}). ` +
          `Grave reuniões assim em partes menores, ou comprima o arquivo manualmente antes (ex: VLC → Mídia → ` +
          `Converter/Salvar → perfil "Audio - MP3", 32kb/s, mono) e carregue o arquivo já comprimido.`
      );
    }
    if (audioBlobAlinhamento.size > LIMITE_BYTES_AUDIO) {
      const tamanhoFinalMB = (audioBlobAlinhamento.size / 1024 / 1024).toFixed(1);
      throw new Error(`Áudio comprimido de ${tamanhoOriginalMB}MB para ${tamanhoFinalMB}MB, mas ainda acima do limite da IA (~25MB). Grave reuniões assim em partes menores.`);
    }
    if (status) status.textContent = `Áudio comprimido de ${tamanhoOriginalMB}MB para ${(audioBlobAlinhamento.size / 1024 / 1024).toFixed(1)}MB. Enviando...`;
  }
  const tipoAudio = audioBlobAlinhamento.type || mimeTypeGravacaoAtual || "audio/webm";
  const nomeArquivo = novoCaminho(extensaoPara(tipoAudio));
  const { error: erroUpload } = await bucket().upload(nomeArquivo, await audioBlobAlinhamento.arrayBuffer(), { contentType: tipoAudio });
  if (erroUpload) throw new Error("Erro ao enviar áudio: " + erroUpload.message);
  audioPathAlinhamento = nomeArquivo;
  return urlDoAudio(nomeArquivo);
}

el("gravar").addEventListener("click", async () => {
  const status = el("status");
  status.textContent = "";
  if (!navigator.mediaDevices || !window.MediaRecorder) {
    status.textContent = "Seu navegador não suporta gravação de áudio.";
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    segmentosGravados = [];
    segmentosFinalizados = [];
    gravacaoSegmentadaAtiva = true;
    // Só reinicia o gravador quando o corte foi pedido pelo nosso timer. Uma
    // parada "do nada" (ex: iPhone interrompendo o microfone) encerra a
    // gravação em vez de ser confundida com corte e gerar partes vazias.
    let corteProgramado = false;

    // Mantém a tela ligada durante a gravação (no iPhone, tela apagando
    // interrompe o microfone). Se o navegador não suportar, segue sem.
    try {
      if (navigator.wakeLock) wakeLockGravacao = await navigator.wakeLock.request("screen");
    } catch {
      wakeLockGravacao = null;
    }

    // Cria (e, internamente, recria a cada corte de segmento) o gravador
    // sobre o mesmo stream de microfone, sem o usuário perceber nada.
    function iniciarSegmento() {
      const chunks = [];
      audioChunksAlinhamento = chunks;
      mimeTypeGravacaoAtual = mimeTypeSuportadoGravacao();
      mediaRecorderAlinhamento = mimeTypeGravacaoAtual
        ? new MediaRecorder(stream, { mimeType: mimeTypeGravacaoAtual, audioBitsPerSecond: BITRATE_GRAVACAO })
        : new MediaRecorder(stream, { audioBitsPerSecond: BITRATE_GRAVACAO });
      // Em alguns navegadores (ex. iOS Safari) o mimeType efetivo só fica
      // disponível depois de criado o MediaRecorder, mesmo sem passar opções.
      mimeTypeGravacaoAtual = mediaRecorderAlinhamento.mimeType || mimeTypeGravacaoAtual || "audio/webm";
      mediaRecorderAlinhamento.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data);
      };
      let tratado = false;
      mediaRecorderAlinhamento.onstop = async () => {
        // O Safari/iOS pode disparar 'stop' mais de uma vez pro mesmo gravador.
        if (tratado) return;
        tratado = true;

        const segmento = new Blob(chunks, { type: mimeTypeGravacaoAtual });
        if (segmento.size >= TAMANHO_MINIMO_SEGMENTO_BYTES) segmentosGravados.push(segmento);

        if (gravacaoSegmentadaAtiva && corteProgramado) {
          // Corte por tempo — segue gravando sem o usuário notar.
          corteProgramado = false;
          try {
            iniciarSegmento();
            mediaRecorderAlinhamento.start();
            return;
          } catch {
            // Não deu pra reiniciar (microfone indisponível): encerra com o que já tem.
          }
        }

        // Encerramento: usuário clicou "Parar" ou o navegador parou sozinho.
        gravacaoSegmentadaAtiva = false;
        clearInterval(segmentoRestartInterval);
        clearInterval(gravacaoTimerInterval);
        el("parar").classList.add("hidden");
        el("gravar").classList.remove("hidden");
        stream.getTracks().forEach((t) => t.stop());
        if (wakeLockGravacao) {
          wakeLockGravacao.release().catch(() => {});
          wakeLockGravacao = null;
        }
        const preview = el("preview");

        if (segmentosGravados.length === 0) {
          status.textContent = "Nenhum áudio foi capturado. No iPhone, mantenha a tela ligada e o app aberto durante toda a gravação.";
          return;
        }
        el("transcrever").classList.remove("hidden");

        if (segmentosGravados.length > 1) {
          // Gravação longa, dividida em partes — mantém só o fluxo novo
          // (segmentosFinalizados); não toca em audioBlobAlinhamento/
          // audioPathAlinhamento, que seguem exclusivos do fluxo de
          // arquivo único (usado por "usar áudio do computador").
          segmentosFinalizados = segmentosGravados.slice();
          preview.src = URL.createObjectURL(segmentosGravados[segmentosGravados.length - 1]);
          preview.classList.remove("hidden");
          const tamanhos = segmentosGravados.map((s) => Math.round(s.size / 1024) + "KB").join(", ");
          status.textContent = `Gravação longa dividida em ${segmentosGravados.length} partes automaticamente (${tamanhos}). Clique em "Transcrever com IA" para processar todas, ou salve o ${cfg.nome} direto (sem áudio anexado).`;
          return;
        }

        // Só um segmento (gravação não passou do corte) — comportamento
        // idêntico ao de antes, usando o fluxo de arquivo único normal.
        audioBlobAlinhamento = segmentosGravados[0];
        preview.src = URL.createObjectURL(audioBlobAlinhamento);
        preview.classList.remove("hidden");
        try {
          await garantirAudioEnviado();
          status.textContent = `Áudio salvo. Clique em "Transcrever com IA" para gerar a ata automaticamente, ou salve o ${cfg.nome} direto.`;
        } catch (err) {
          status.textContent = "Gravação pronta, mas houve erro ao salvar o áudio: " + err.message;
        }
      };
    }

    iniciarSegmento();
    mediaRecorderAlinhamento.start();
    gravacaoInicioTs = Date.now();
    el("timer").textContent = "00:00";
    clearInterval(gravacaoTimerInterval);
    clearInterval(segmentoRestartInterval);
    // Corta a gravação técnica a cada DURACAO_SEGMENTO_MS (o onstop acima
    // já reinicia na hora) — reuniões longas nunca geram um único arquivo
    // grande demais pro tempo que a IA tem pra transcrever.
    segmentoRestartInterval = setInterval(() => {
      if (mediaRecorderAlinhamento && mediaRecorderAlinhamento.state === "recording") {
        corteProgramado = true;
        mediaRecorderAlinhamento.stop();
      }
    }, DURACAO_SEGMENTO_MS);
    gravacaoTimerInterval = setInterval(() => {
      const segundos = Math.floor((Date.now() - gravacaoInicioTs) / 1000);
      el("timer").textContent = formatarTimer(segundos);
    }, 1000);
    el("gravar").classList.add("hidden");
    el("parar").classList.remove("hidden");
    el("transcrever").classList.add("hidden");
    el("preview").classList.add("hidden");
    audioPathAlinhamento = null;
  } catch (err) {
    status.textContent = "Não foi possível acessar o microfone: " + err.message;
  }
});

el("parar").addEventListener("click", () => {
  gravacaoSegmentadaAtiva = false;
  clearInterval(segmentoRestartInterval);
  if (mediaRecorderAlinhamento && mediaRecorderAlinhamento.state !== "inactive") {
    mediaRecorderAlinhamento.stop();
  }
  clearInterval(gravacaoTimerInterval);
  el("parar").classList.add("hidden");
  el("gravar").classList.remove("hidden");
});

el("arquivo").addEventListener("click", () => {
  el("input-arquivo").click();
});

el("input-arquivo").addEventListener("change", async (e) => {
  const escolhido = e.target.files[0];
  e.target.value = "";
  if (!escolhido) return;
  let tipoReal;
  try {
    tipoReal = await tipoRealDoAudio(escolhido);
  } catch {
    el("status").textContent = "Não consegui ler o arquivo. Se ele está só na nuvem (OneDrive), abra-o uma vez para baixar e tente de novo.";
    return;
  }
  const arquivo = tipoReal ? new Blob([escolhido], { type: tipoReal }) : escolhido;
  audioBlobAlinhamento = arquivo;
  mimeTypeGravacaoAtual = arquivo.type || "audio/webm";
  audioPathAlinhamento = null;
  segmentosGravados = [];
  segmentosFinalizados = [];
  const preview = el("preview");
  preview.src = URL.createObjectURL(arquivo);
  preview.classList.remove("hidden");
  el("transcrever").classList.remove("hidden");
  const tamanhoMB = (arquivo.size / 1024 / 1024).toFixed(1);
  el("status").textContent =
    arquivo.size > LIMITE_BYTES_AUDIO
      ? `Arquivo carregado (${tamanhoMB}MB) — acima do limite da IA, será comprimido automaticamente ao transcrever/salvar.`
      : `Arquivo carregado (${tamanhoMB}MB). Pode transcrever com IA ou salvar direto.`;
});

el("transcrever").addEventListener("click", async () => {
  const status = el("status");
  const btn = el("transcrever");

  if (segmentosFinalizados.length > 1) {
    // Gravação longa cortada automaticamente em partes — fluxo separado,
    // não mexe em audioBlobAlinhamento/garantirAudioEnviado.
    btn.disabled = true;
    try {
      await transcreverSegmentos(segmentosFinalizados, status);
    } catch (err) {
      status.textContent = "Erro: " + err.message;
    } finally {
      btn.disabled = false;
    }
    return;
  }

  if (!audioBlobAlinhamento) return;

  btn.disabled = true;
  status.textContent = "Enviando áudio...";
  try {
    const audioUrl = await garantirAudioEnviado();

    status.textContent = "Transcrevendo com IA (pode levar um minuto)...";
    const resp = await fetch("/api/transcrever", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ audioUrl, tipo: cfg.tipoIA }),
    });
    const textoResp = await resp.text();
    let data;
    try {
      data = JSON.parse(textoResp);
    } catch {
      // O servidor devolveu algo que não é JSON (ex: página de erro/timeout
      // da própria Vercel) — provavelmente a transcrição demorou demais.
      throw new Error(
        resp.status === 504 || resp.status === 0
          ? "O servidor demorou demais pra transcrever (áudio muito longo). Tente um áudio mais curto."
          : `Resposta inesperada do servidor (status ${resp.status}).`
      );
    }
    if (!resp.ok) throw new Error(data.error || "Erro ao transcrever.");

    const assuntoTexto = typeof data.assunto === "string" ? data.assunto : "";
    if (assuntoTexto && !el("assunto").value.trim()) {
      el("assunto").value = assuntoTexto;
    }
    const ataTexto = typeof data.ata === "string" ? data.ata : JSON.stringify(data.ata, null, 2);
    const obsAtual = el("observacao").value.trim();
    el("observacao").value = obsAtual ? obsAtual + "\n\n" + ataTexto : ataTexto;
    status.textContent = "Transcrição pronta — revise o texto antes de salvar.";
  } catch (err) {
    status.textContent = "Erro: " + err.message;
  } finally {
    btn.disabled = false;
  }
});

el("form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const feedback = el("mensagem");
  feedback.textContent = "";
  feedback.className = "feedback";

  if (!setorSelecionadoId) {
    feedback.textContent = `Selecione um setor no topo da tela antes de registrar um ${cfg.nome}.`;
    feedback.className = "feedback error";
    return;
  }

  const assunto = el("assunto").value.trim();
  if (!assunto) return;

  // O áudio privado fica na pasta do setor em que foi enviado.
  if (cfg.privado && audioPathAlinhamento && !audioPathAlinhamento.startsWith(`${setorSelecionadoId}/`)) {
    feedback.textContent = "Este áudio foi gravado com outro setor selecionado. Volte para aquele setor para salvar.";
    feedback.className = "feedback error";
    return;
  }

  const payload = {
    setor_id: Number(setorSelecionadoId),
    funcionario_id: el("funcionario").value || null,
    assunto,
    data: el("data").value,
    observacao: el("observacao").value.trim(),
    audio_path: audioPathAlinhamento,
  };

  try {
    const { error } = await db.from(cfg.tabela).insert(payload);
    if (error) throw new Error(error.message);
    feedback.textContent = `${cfg.Nome} registrado com sucesso!`;
    feedback.className = "feedback success";
    el("form").reset();
    resetarGravacao();
    el("data").value = hojeISO();
    carregar();
  } catch (err) {
    feedback.textContent = erroAmigavel(err.message);
    feedback.className = "feedback error";
  }
});

async function carregar() {
  const tbody = el("tabela").querySelector("tbody");
  const area = document.getElementById("imprimir-alinhamento-area");
  if (secao.contains(area)) area.firstElementChild.innerHTML = "";
  if (!setorSelecionadoId) {
    tbody.innerHTML = '<tr><td colspan="5">Nenhum setor selecionado.</td></tr>';
    return;
  }
  tbody.innerHTML = '<tr><td colspan="5">Carregando...</td></tr>';

  try {
    const { data: rows, error } = await comTimeout(
      db
        .from(cfg.tabela)
        .select("*, op_funcionarios(nome)")
        .eq("setor_id", setorSelecionadoId)
        .order("data", { ascending: false })
        .order("id", { ascending: false })
    );
    if (error) throw new Error(error.message);

    if (rows.length === 0) {
      tbody.innerHTML = `<tr><td colspan="5">Nenhum ${cfg.nome} registrado ainda.</td></tr>`;
      return;
    }

    const links = await linksDosAudios(rows.map((a) => a.audio_path).filter(Boolean));
    tbody.innerHTML = rows
      .map((a) => {
        let acoes = `<button class="link-btn" data-id="${a.id}" data-acao="editar">editar</button> `;
        acoes += `<button class="link-btn" data-id="${a.id}" data-acao="pdf">PDF</button> `;
        if (souAdmin()) acoes += `<button class="link-btn danger" data-id="${a.id}" data-acao="excluir">excluir</button>`;
        const audioTag = links[a.audio_path]
          ? `<audio controls preload="none" src="${escapeHtml(links[a.audio_path])}"></audio>`
          : "";
        return `
        <tr>
          <td>${formatDate(a.data)}</td>
          <td>${escapeHtml(a.op_funcionarios?.nome || cfg.semColaborador)}</td>
          <td>${escapeHtml(a.assunto)}</td>
          <td class="observacao">${a.observacao ? escapeHtml(a.observacao).replace(/\n/g, "<br>") : '<span class="muted">—</span>'}${audioTag}</td>
          <td class="acoes">${acoes}</td>
        </tr>`;
      })
      .join("");

    tbody.querySelectorAll(".link-btn[data-acao]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = btn.dataset.id;
        const acao = btn.dataset.acao;
        if (acao === "pdf") {
          const alinhamento = rows.find((a) => String(a.id) === String(id));
          if (!alinhamento) return;
          const nomeColaborador = alinhamento.op_funcionarios?.nome || cfg.semColaborador;
          // A área de impressão precisa estar dentro da aba visível.
          secao.appendChild(area);
          document.getElementById("imprimir-alinhamento-conteudo").innerHTML = `
            <h2>${escapeHtml(alinhamento.assunto)}</h2>
            <p class="muted">${cfg.Nome} · ${escapeHtml(nomeColaborador)} · ${formatDate(alinhamento.data)}</p>
            <div class="ata-texto">${alinhamento.observacao ? escapeHtml(alinhamento.observacao) : "Sem observação registrada."}</div>
          `;
          document.body.classList.add("imprimir-alinhamento");
          window.print();
          document.body.classList.remove("imprimir-alinhamento");
          return;
        }
        if (acao === "excluir") {
          if (!confirm(`Excluir este ${cfg.nome}?`)) return;
          const caminho = rows.find((a) => String(a.id) === String(id))?.audio_path;
          if (cfg.privado && caminho) {
            const { error } = await bucket().remove([caminho]);
            if (error) return alert("Erro ao apagar o áudio: " + error.message);
          }
          const { error } = await db.from(cfg.tabela).delete().eq("id", id);
          if (error) return alert("Erro ao excluir: " + error.message);
        } else if (acao === "editar") {
          const alinhamento = rows.find((a) => String(a.id) === String(id));
          if (!alinhamento) return;

          const edicao = await abrirEditorRegistro(alinhamento);
          if (!edicao) return;
          const assuntoLimpo = edicao.assunto.trim();
          if (!assuntoLimpo) return alert("O assunto não pode ficar vazio.");
          const novaObs = edicao.observacao;

          const payload = {};
          if (assuntoLimpo !== alinhamento.assunto) payload.assunto = assuntoLimpo;
          if (novaObs.trim() !== alinhamento.observacao) payload.observacao = novaObs.trim();

          if (Object.keys(payload).length === 0) return;
          const { error } = await db.from(cfg.tabela).update(payload).eq("id", id);
          if (error) return alert(`Erro ao editar ${cfg.nome}: ` + error.message);
        }
        carregar();
      });
    });
  } catch (e) {
    tbody.innerHTML = `<tr><td colspan="5">${escapeHtml(erroAmigavel(e.message))}</td></tr>`;
  }
}

// Há gravação ou texto ainda não salvo nesta aba?
function emUso() {
  return (
    gravacaoSegmentadaAtiva ||
    !!audioBlobAlinhamento ||
    segmentosFinalizados.length > 0 ||
    !!el("assunto").value.trim() ||
    !!el("observacao").value.trim()
  );
}

function preencherColaboradores(opcoes) {
  el("funcionario").innerHTML = `<option value="">${cfg.semColaborador}</option>` + opcoes;
}

return { aba: cfg.aba, carregar, emUso, preencherColaboradores };
}

const registrosConversa = [
  criarRegistroConversa({
    aba: "alinhamentos", nome: "alinhamento", Nome: "Alinhamento", semColaborador: "Setor em geral",
    tabela: "op_alinhamentos", bucket: "op_audios", privado: false, tipoIA: "alinhamento",
  }),
  criarRegistroConversa({
    aba: "feedback", nome: "feedback", Nome: "Feedback", semColaborador: "Equipe em geral",
    tabela: "op_feedbacks", bucket: "op_feedback_audios", privado: true, tipoIA: "feedback",
    sql: "supabase-migration-feedback.sql",
  }),
];

// ---------- máquinas (só setor de Terraplanagem) ----------
let maquinasCache = [];

function textoDesde(iso) {
  if (!iso) return "—";
  const dias = Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
  return `${new Date(iso).toLocaleDateString("pt-BR")} · ${dias <= 0 ? "hoje" : dias === 1 ? "1 dia" : dias + " dias"}`;
}

async function loadMaquinas() {
  const tbody = document.querySelector("#tbl-maquinas tbody");
  if (!setorSelecionadoId) {
    tbody.innerHTML = '<tr><td colspan="6">Nenhum setor selecionado.</td></tr>';
    return;
  }
  tbody.innerHTML = '<tr><td colspan="6">Carregando…</td></tr>';
  try {
    const { data, error } = await comTimeout(
      db.from("op_maquinas").select("*").eq("setor_id", setorSelecionadoId).order("ativo", { ascending: false }).order("codigo")
    );
    if (error) throw new Error(error.message);
    maquinasCache = data;
    renderMaquinas();
    loadHorimetros();
  } catch (e) {
    const faltaTabela = /op_maquinas/.test(e.message);
    tbody.innerHTML = `<tr><td colspan="6">${
      faltaTabela ? "Falta rodar o SQL supabase-migration-maquinas.sql no Supabase." : "Erro: " + escapeHtml(e.message)
    }</td></tr>`;
  }
}

function renderMaquinas() {
  const tbody = document.querySelector("#tbl-maquinas tbody");
  const filtroSel = document.getElementById("fil-maq-local");
  const filtroAtual = filtroSel.value;

  const locais = [...new Set(maquinasCache.map((m) => m.local_atual).filter(Boolean))].sort((a, b) => a.localeCompare(b, "pt-BR"));
  document.getElementById("maq-locais").innerHTML = locais.map((l) => `<option value="${escapeHtml(l)}"></option>`).join("");
  filtroSel.innerHTML =
    '<option value="">Todos os locais</option>' + locais.map((l) => `<option value="${escapeHtml(l)}">${escapeHtml(l)}</option>`).join("");
  filtroSel.value = locais.includes(filtroAtual) ? filtroAtual : "";

  const lista = maquinasCache.filter((m) => !filtroSel.value || m.local_atual === filtroSel.value);
  if (!lista.length) {
    tbody.innerHTML = '<tr><td colspan="6">Nenhuma máquina cadastrada.</td></tr>';
    return;
  }
  tbody.innerHTML = lista
    .map(
      (m) => `
    <tr class="${m.ativo ? "" : "inativo"}" data-id="${m.id}">
      <td><strong>${escapeHtml(m.codigo)}</strong></td>
      <td>${escapeHtml(m.modelo)}</td>
      <td>${escapeHtml(m.prestador)}</td>
      <td>
        <input type="text" class="maq-local-input" list="maq-locais" value="${escapeHtml(m.local_atual)}" placeholder="Informar local" ${m.ativo ? "" : "disabled"}>
        <button class="btn small secondary" data-acao="mover" ${m.ativo ? "" : "disabled"}>Mover</button>
      </td>
      <td>${textoDesde(m.local_desde)}</td>
      <td class="acoes">
        <button class="link-btn" data-acao="historico">histórico</button>
        <button class="link-btn" data-acao="toggle" data-ativo="${m.ativo ? 1 : 0}">${m.ativo ? "desativar" : "reativar"}</button>
      </td>
    </tr>`
    )
    .join("");

  tbody.querySelectorAll("tr[data-id]").forEach((tr) => {
    const id = tr.dataset.id;
    const input = tr.querySelector(".maq-local-input");
    tr.querySelector('[data-acao="mover"]').addEventListener("click", () => moverMaquina(id, input.value));
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") moverMaquina(id, input.value);
    });
    tr.querySelector('[data-acao="historico"]').addEventListener("click", () => alternarHistoricoMaquina(tr));
    tr.querySelector('[data-acao="toggle"]').addEventListener("click", async (e) => {
      const { error } = await db.from("op_maquinas").update({ ativo: e.currentTarget.dataset.ativo !== "1" }).eq("id", id);
      if (error) return alert("Erro ao atualizar máquina: " + error.message);
      loadMaquinas();
    });
  });
}

// Registra a mudança de local: atualiza o local atual e guarda uma linha no
// histórico (para saber onde a máquina esteve e por quanto tempo).
async function moverMaquina(id, novoLocal) {
  novoLocal = novoLocal.trim();
  const maquina = maquinasCache.find((m) => String(m.id) === String(id));
  if (!maquina || !novoLocal || novoLocal === maquina.local_atual) return;
  const agora = new Date().toISOString();
  const { error } = await db.from("op_maquinas").update({ local_atual: novoLocal, local_desde: agora }).eq("id", id);
  if (error) return alert("Erro ao atualizar o local: " + error.message);
  const { error: errHist } = await db.from("op_maquinas_historico").insert({ maquina_id: id, local: novoLocal, em: agora });
  if (errHist) alert("Local atualizado, mas o histórico não foi salvo: " + errHist.message);
  loadMaquinas();
}

async function alternarHistoricoMaquina(tr) {
  const proxima = tr.nextElementSibling;
  if (proxima && proxima.classList.contains("maq-hist")) {
    proxima.remove();
    return;
  }
  const linha = document.createElement("tr");
  linha.className = "maq-hist";
  linha.innerHTML = '<td colspan="6">Carregando histórico…</td>';
  tr.after(linha);
  const { data, error } = await db
    .from("op_maquinas_historico")
    .select("*")
    .eq("maquina_id", tr.dataset.id)
    .order("em", { ascending: false })
    .limit(50);
  if (error) {
    linha.innerHTML = `<td colspan="6">Erro: ${escapeHtml(error.message)}</td>`;
    return;
  }
  if (!data.length) {
    linha.innerHTML = '<td colspan="6">Nenhuma mudança de local registrada ainda.</td>';
    return;
  }
  // Cada entrada vale até a próxima; a mais recente vale até agora.
  const itens = data.map((h, i) => {
    const fim = i === 0 ? Date.now() : new Date(data[i - 1].em).getTime();
    const dias = Math.max(0, Math.floor((fim - new Date(h.em).getTime()) / 86400000));
    const dataTxt = new Date(h.em).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
    return `<li>${dataTxt} — <strong>${escapeHtml(h.local)}</strong> <span class="muted">(${dias === 0 ? "menos de 1 dia" : dias === 1 ? "1 dia" : dias + " dias"}${i === 0 ? ", até agora" : ""})</span></li>`;
  });
  linha.innerHTML = `<td colspan="6"><ul class="maq-hist-lista">${itens.join("")}</ul></td>`;
}

document.getElementById("fil-maq-local").addEventListener("change", renderMaquinas);

// ---------- horímetro (início/final do mês, enviado pelo operador) ----------
function linkHorimetro(token) {
  return new URL(`horimetro.html?m=${token}`, location.href).href;
}

function mesAnteriorISO(mesISO) {
  const [ano, mes] = mesISO.split("-").map(Number);
  const d = new Date(ano, mes - 2, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
}

function fmtHoras(n) {
  return Number(n).toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

async function loadHorimetros() {
  const tbody = document.querySelector("#tbl-horimetro tbody");
  const inputMes = document.getElementById("hor-mes-painel");
  preencherPeriodoPadrao(inputMes, hojeISO().slice(0, 7));
  const mes = inputMes.value + "-01";
  const anterior = mesAnteriorISO(mes);
  const ativas = maquinasCache.filter((m) => m.ativo);
  if (!ativas.length) {
    tbody.innerHTML = '<tr><td colspan="5">Nenhuma máquina ativa.</td></tr>';
    return;
  }
  try {
    const { data, error } = await comTimeout(
      db.from("op_horimetros").select("*").in("maquina_id", ativas.map((m) => m.id)).in("mes", [mes, anterior])
    );
    if (error) throw new Error(error.message);
    const leitura = (maquinaId, mesRef, tipo) => data.find((h) => h.maquina_id === maquinaId && h.mes === mesRef && h.tipo === tipo);

    let totalHoras = 0;
    const linhas = ativas.map((m) => {
      const ini = leitura(m.id, mes, "inicio");
      const fim = leitura(m.id, mes, "fim");
      const fimAnterior = leitura(m.id, anterior, "fim");
      const inicioEfetivo = ini ? ini.valor : fimAnterior ? fimAnterior.valor : null;
      const horas = fim && inicioEfetivo != null ? fim.valor - inicioEfetivo : null;
      if (horas != null) totalHoras += horas;
      const dica = (h) => (h ? `Enviado por ${h.operador} em ${new Date(h.registrado_em).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}` : "");
      return `
      <tr data-id="${m.id}" data-token="${m.horimetro_token}">
        <td><strong>${escapeHtml(m.codigo)}</strong> <span class="muted">${escapeHtml(m.modelo)}</span></td>
        <td>
          <input type="number" class="hor-input" data-tipo="inicio" step="0.1" min="0" inputmode="decimal" value="${ini ? ini.valor : ""}" placeholder="${fimAnterior ? fmtHoras(fimAnterior.valor) : "—"}" title="${escapeHtml(dica(ini) || (fimAnterior ? "Usando o final do mês anterior" : ""))}">
        </td>
        <td>
          <input type="number" class="hor-input" data-tipo="fim" step="0.1" min="0" inputmode="decimal" value="${fim ? fim.valor : ""}" placeholder="—" title="${escapeHtml(dica(fim))}">
        </td>
        <td>${horas != null ? `<strong>${fmtHoras(horas)} h</strong>` : `<span class="muted">${fim ? "falta o início" : ini || fimAnterior ? "falta o final" : "sem leituras"}</span>`}</td>
        <td class="acoes">
          <button class="link-btn" data-acao="copiar-link-hor">copiar link</button>
          <a class="link-btn" target="_blank" rel="noopener" href="${escapeHtml(
            linkWhatsapp("", `Informe o horímetro da máquina ${m.codigo} (${m.modelo}) por este link: ${linkHorimetro(m.horimetro_token)}`)
          )}">whatsapp</a>
        </td>
      </tr>`;
    });
    linhas.push(`<tr class="hor-total"><td colspan="3"><strong>Total do mês</strong></td><td colspan="2"><strong>${fmtHoras(totalHoras)} h</strong></td></tr>`);
    tbody.innerHTML = linhas.join("");

    tbody.querySelectorAll("tr[data-id]").forEach((tr) => {
      const maquinaId = Number(tr.dataset.id);
      tr.querySelectorAll(".hor-input").forEach((input) => {
        input.addEventListener("change", () => salvarHorimetroPainel(maquinaId, mes, input.dataset.tipo, input.value, tr));
      });
      const btn = tr.querySelector('[data-acao="copiar-link-hor"]');
      btn.addEventListener("click", async () => {
        const link = linkHorimetro(tr.dataset.token);
        try {
          await navigator.clipboard.writeText(link);
          const original = btn.textContent;
          btn.textContent = "link copiado!";
          setTimeout(() => (btn.textContent = original), 2000);
        } catch {
          prompt("Copie o link do horímetro:", link);
        }
      });
    });
  } catch (e) {
    const faltaTabela = /op_horimetros|horimetro/.test(e.message);
    tbody.innerHTML = `<tr><td colspan="5">${
      faltaTabela ? "Falta rodar o SQL supabase-migration-maquinas.sql no Supabase." : "Erro: " + escapeHtml(e.message)
    }</td></tr>`;
  }
}

// Correção feita direto no painel (quando o operador digitou errado).
async function salvarHorimetroPainel(maquinaId, mes, tipo, texto, tr) {
  const valor = parseFloat(texto);
  if (Number.isNaN(valor) || valor < 0) return loadHorimetros();
  const outroTipo = tipo === "inicio" ? "fim" : "inicio";
  const outroTexto = tr.querySelector(`.hor-input[data-tipo="${outroTipo}"]`).value;
  const outro = outroTexto === "" ? null : parseFloat(outroTexto);
  if (outro != null && !Number.isNaN(outro)) {
    const ini = tipo === "inicio" ? valor : outro;
    const fim = tipo === "fim" ? valor : outro;
    if (fim < ini) {
      alert("O horímetro do final não pode ser menor que o do início.");
      return loadHorimetros();
    }
    if (fim - ini > 744) {
      alert("A diferença passa de 744 horas (um mês inteiro). Confira o número digitado.");
      return loadHorimetros();
    }
  }
  const nome = (meuPerfil && meuPerfil.nome) || "Painel";
  const { error } = await db
    .from("op_horimetros")
    .upsert({ maquina_id: maquinaId, mes, tipo, valor, operador: nome, registrado_em: new Date().toISOString() }, { onConflict: "maquina_id,mes,tipo" });
  if (error) alert("Erro ao salvar horímetro: " + error.message);
  loadHorimetros();
}

document.getElementById("hor-mes-painel").addEventListener("change", loadHorimetros);

document.getElementById("form-maquina").addEventListener("submit", async (e) => {
  e.preventDefault();
  const codigo = document.getElementById("maq-codigo").value.trim();
  const modelo = document.getElementById("maq-modelo").value.trim();
  const prestador = document.getElementById("maq-prestador").value.trim();
  const local = document.getElementById("maq-local").value.trim();
  if (!codigo || !setorSelecionadoId) return;
  const agora = new Date().toISOString();
  const payload = { setor_id: Number(setorSelecionadoId), codigo, modelo, prestador };
  if (local) Object.assign(payload, { local_atual: local, local_desde: agora });
  const { data, error } = await db.from("op_maquinas").insert(payload).select().single();
  if (error) {
    return alert(error.code === "23505" ? "Já existe uma máquina com esse código neste setor." : "Erro ao adicionar máquina: " + error.message);
  }
  if (local) {
    const { error: errHist } = await db.from("op_maquinas_historico").insert({ maquina_id: data.id, local, em: agora });
    if (errHist) alert("Máquina adicionada, mas o histórico não foi salvo: " + errHist.message);
  }
  e.target.reset();
  loadMaquinas();
});

// ---------- lavagens (só setor do lavador) ----------
let lavagensCache = [];
let soEmAbertoLavagens = false; // botão "Só em aberto" da tabela de registros
let linksLavagem = null;

const SITUACAO_LAVAGEM = {
  fila: ["Na fila", "status-aberto"],
  lavando: ["Lavando", "status-andamento"],
  concluida: ["Concluída", "status-concluido"],
  cancelada: ["Removida", "status-aberto"],
};

function dataHora(iso) {
  return iso ? new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—";
}

function textoMinutos(min) {
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)}h${String(min % 60).padStart(2, "0")}`;
}

function minutosEntre(de, ate) {
  return de && ate ? Math.max(0, Math.round((new Date(ate) - new Date(de)) / 60000)) : null;
}

function erroLavagem(e) {
  return /op_lavage|op_fotos/.test(e.message) ? "Falta rodar o SQL supabase-migration-lavagens.sql no Supabase." : "Erro: " + e.message;
}

function placaBuscada(id) {
  return document.getElementById(id).value.toUpperCase().replace(/[^A-Z0-9-]/g, "");
}

async function carregarLinksLavagem() {
  const { data, error } = await comTimeout(db.from("op_lavagem_links").select("*").eq("setor_id", setorSelecionadoId).maybeSingle());
  if (error) throw new Error(error.message);
  if (!data) throw new Error("Este setor ainda não tem link de lavagem. Rode o SQL supabase-migration-lavagens.sql no Supabase.");
  linksLavagem = {
    lavador: new URL(`lavagem.html?l=${data.token_lavador}`, location.href).href,
    fila: new URL(`fila.html?f=${data.token_fila}`, location.href).href,
  };
  document.getElementById("btn-lav-abrir").href = linksLavagem.lavador;
  document.getElementById("btn-lav-whatsapp").href = linkWhatsapp("", `Tela do lavador (fila, início e término das lavagens): ${linksLavagem.lavador}`);
  await desenharQrCode("lav-qr-img", linksLavagem.fila);
  await desenharQrCode("lav-qr-lavador-img", linksLavagem.lavador);
}

// Os QR codes do lavador são gerados no próprio aparelho: o link da equipe dá
// controle da fila, então não é enviado a um site de terceiros.
let bibliotecaQr = null;

function carregarBibliotecaQr() {
  if (!bibliotecaQr) {
    bibliotecaQr = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://cdnjs.cloudflare.com/ajax/libs/qrcode-generator/1.4.4/qrcode.min.js";
      script.onload = resolve;
      script.onerror = () => {
        bibliotecaQr = null; // permite tentar de novo
        script.remove();
        reject(new Error("Não foi possível carregar o gerador de QR code. Confira a internet e toque em Atualizar."));
      };
      document.head.appendChild(script);
    });
  }
  return bibliotecaQr;
}

async function desenharQrCode(idImagem, texto) {
  await carregarBibliotecaQr();
  const qr = qrcode(0, "M");
  qr.addData(texto);
  qr.make();
  document.getElementById(idImagem).src = qr.createDataURL(10, 20);
}

// Imprime só a área indicada (ver regras "imprimir-area" no style.css).
function imprimirArea(idArea) {
  const area = document.getElementById(idArea);
  area.classList.add("alvo-impressao");
  document.body.classList.add("imprimir-area");
  // No celular o print() volta antes de a página ser capturada: só limpa depois.
  window.addEventListener(
    "afterprint",
    () => {
      area.classList.remove("alvo-impressao");
      document.body.classList.remove("imprimir-area");
    },
    { once: true }
  );
  window.print();
}

// Registros do setor com chegada no período, do mais novo para o mais antigo.
// O Supabase devolve no máximo 1000 linhas por vez: busca em blocos.
async function buscarLavagens(de, ate, colunas = "*", status = null) {
  const linhas = [];
  for (let inicio = 0; ; inicio += 1000) {
    let consulta = db.from("op_lavagens").select(colunas).eq("setor_id", setorSelecionadoId).gte("chegada_em", de).lt("chegada_em", ate);
    if (status) consulta = consulta.eq("status", status);
    const { data, error } = await comTimeout(consulta.order("chegada_em", { ascending: false }).range(inicio, inicio + 999));
    if (error) throw new Error(error.message);
    linhas.push(...data);
    if (data.length < 1000) return linhas;
  }
}

async function loadLavagens() {
  const aviso = document.getElementById("lav-aviso");
  const tbody = document.querySelector("#tbl-lavagens tbody");
  aviso.textContent = "";
  linksLavagem = null;
  const inputMes = document.getElementById("lav-mes-painel");
  preencherPeriodoPadrao(inputMes, hojeISO().slice(0, 7));
  // Dia escolhido em outro mês deixa de valer quando o mês muda.
  const inputDia = document.getElementById("lav-dia");
  if (inputDia.value && inputDia.value.slice(0, 7) !== inputMes.value) inputDia.value = "";
  const [ano, mes] = inputMes.value.split("-").map(Number);
  const de = new Date(ano, mes - 1, 1).toISOString();
  const ate = new Date(ano, mes, 1).toISOString();
  tbody.innerHTML = '<tr><td colspan="12">Carregando…</td></tr>';
  try {
    await carregarLinksLavagem();
    lavagensCache = await buscarLavagens(de, ate);
    // Fila de agora (últimas 48 h), independente do mês escolhido.
    const { data: abertas, error: errAbertas } = await comTimeout(
      db.from("op_lavagens").select("*").eq("setor_id", setorSelecionadoId).in("status", ["fila", "lavando"])
        .gte("chegada_em", new Date(Date.now() - 48 * 3600000).toISOString()).order("chegada_em")
    );
    if (errAbertas) throw new Error(errAbertas.message);
    renderFilaPainel(abertas);
    renderLavagens();
  } catch (e) {
    aviso.textContent = erroLavagem(e);
    tbody.innerHTML = '<tr><td colspan="12">—</td></tr>';
    document.getElementById("lav-fila-painel").innerHTML = "";
    ["lav-periodo", "lav-totais", "lav-resumo"].forEach((id) => (document.getElementById(id).textContent = ""));
  }
}

function renderFilaPainel(abertas) {
  const lavando = abertas.filter((v) => v.status === "lavando");
  // Mesma ordem da tela do lavador: preferenciais primeiro, depois chegada.
  const fila = abertas.filter((v) => v.status === "fila").sort((a, b) => !!b.preferencial - !!a.preferencial);
  const item = (v, marca, texto) =>
    `<li>${marca} <strong>${escapeHtml(v.placa)}</strong> <span class="muted">${escapeHtml(v.tipo_veiculo)} · ${escapeHtml(v.solicitante)} · ${texto}</span> ${
      v.preferencial ? `<span class="badge prio-alta">Preferencial · ${escapeHtml(v.preferencial)}</span>` : ""
    }</li>`;
  const itens = [
    ...lavando.map((v) => item(v, "🚿", `início ${dataHora(v.inicio_em)} · ${escapeHtml(v.lavador)}`)),
    ...fila.map((v, i) => item(v, `${i + 1}º`, `chegou ${dataHora(v.chegada_em)}`)),
  ];
  document.getElementById("lav-fila-painel").innerHTML = itens.length ? `<ul class="fila-lista">${itens.join("")}</ul>` : '<p class="muted">Nenhum veículo agora.</p>';
}

function renderLavagens() {
  const busca = placaBuscada("lav-busca");
  const dia = document.getElementById("lav-dia").value; // vazio = mês inteiro
  const lista = lavagensCache.filter(
    // "sv-SE" escreve a data local como AAAA-MM-DD, o formato do campo de data.
    (v) => (!dia || new Date(v.chegada_em).toLocaleDateString("sv-SE") === dia) && (!busca || v.placa.includes(busca))
  );
  document.getElementById("btn-lav-mes-todo").classList.toggle("hidden", !dia);
  const concluidas = lista.filter((v) => v.status === "concluida");
  // Em aberto = na fila ou em lavagem. O filtro vale só para a tabela: os
  // totais acima continuam mostrando o dia/mês inteiro.
  const abertos = lista.filter((v) => v.status === "fila" || v.status === "lavando");
  const botaoAberto = document.getElementById("btn-lav-aberto");
  botaoAberto.textContent = `Só em aberto (${abertos.length})`;
  botaoAberto.setAttribute("aria-pressed", String(soEmAbertoLavagens));
  botaoAberto.classList.toggle("primary", soEmAbertoLavagens);
  botaoAberto.classList.toggle("secondary", !soEmAbertoLavagens);
  const exibidos = soEmAbertoLavagens ? abertos : lista;
  const media = (valores) => (valores.length ? textoMinutos(Math.round(valores.reduce((a, b) => a + b, 0) / valores.length)) : "—");
  // Mesmo agrupamento de nomes da aba Indicadores, para os números baterem.
  const contagem = (campo) =>
    agruparPorNome(concluidas, (v) => v[campo] || "").map((g) => `${escapeHtml(g.nome)}: ${g.itens.length}`).join(" · ") || "—";
  const [ano, mes] = document.getElementById("lav-mes-painel").value.split("-").map(Number);
  const periodo = dia ? dia.split("-").reverse().join("/") : new Date(ano, mes - 1, 1).toLocaleDateString("pt-BR", { month: "long", year: "numeric" });
  document.getElementById("lav-periodo").textContent = `Totais de ${periodo}${busca ? ` · placa com "${busca}"` : ""} (pela data de chegada)`;
  const quantos = (status) => lista.filter((v) => v.status === status).length;
  const removidos = quantos("cancelada");
  const totais = [
    [lista.length - removidos, "Veículos"],
    [concluidas.length, "Concluídas"],
    [quantos("lavando"), "Em lavagem"],
    [quantos("fila"), "Na fila"],
    ...(removidos ? [[removidos, "Removidos"]] : []),
  ];
  document.getElementById("lav-totais").innerHTML = totais
    .map(([n, rotulo]) => `<div class="resumo-card"><div class="resumo-num">${n}</div><div class="resumo-label">${rotulo}</div></div>`)
    .join("");
  const tempoTotal = concluidas.reduce((soma, v) => soma + (minutosEntre(v.inicio_em, v.fim_em) || 0), 0);
  document.getElementById("lav-resumo").innerHTML = `
    <strong>Tempo total de lavagem: ${textoMinutos(tempoTotal)}</strong> · preferenciais concluídos: ${concluidas.filter((v) => v.preferencial).length}
    · espera média ${media(concluidas.map((v) => minutosEntre(v.chegada_em, v.inicio_em)).filter((m) => m != null))}
    · lavagem média ${media(concluidas.map((v) => minutosEntre(v.inicio_em, v.fim_em)).filter((m) => m != null))}
    <br><span class="muted">Por tipo: ${contagem("tipo_veiculo")}<br>Por lavador: ${contagem("lavador")}</span>`;

  const tbody = document.querySelector("#tbl-lavagens tbody");
  if (!exibidos.length) {
    tbody.innerHTML = `<tr><td colspan="12">${soEmAbertoLavagens ? "Nenhum veículo em aberto" : "Nenhum registro"} ${dia ? "neste dia" : "neste mês"}.</td></tr>`;
    return;
  }
  const minutos = (m) => (m == null ? "—" : textoMinutos(m));
  tbody.innerHTML = exibidos
    .map((v) => {
      const [rotulo, classe] = SITUACAO_LAVAGEM[v.status];
      // Gravado como "Motorista · Setor"; registros antigos têm um texto só.
      const [motorista, ...setor] = v.solicitante.split(" · ");
      return `
      <tr>
        <td>${new Date(v.chegada_em).toLocaleDateString("pt-BR")} <strong>${escapeHtml(v.placa)}</strong>${
          v.preferencial ? `<br><span class="badge prio-alta">${escapeHtml(v.preferencial)}</span>` : ""
        }</td>
        <td>${escapeHtml(v.tipo_veiculo)}</td>
        <td>${escapeHtml(motorista)}</td>
        <td>${escapeHtml(setor.join(" · ") || "—")}</td>
        <td>${dataHora(v.chegada_em)}</td>
        <td>${dataHora(v.inicio_em)}</td>
        <td>${dataHora(v.fim_em)}</td>
        <td>${minutos(minutosEntre(v.chegada_em, v.inicio_em))}</td>
        <td>${minutos(minutosEntre(v.inicio_em, v.fim_em))}</td>
        <td>${escapeHtml(v.lavador || "—")}</td>
        <td><span class="badge ${classe}">${rotulo}</span></td>
        <td class="acoes">
          ${v.fotos.length ? `<button class="link-btn" data-acao="fotos" data-id="${v.id}">📷 ${v.fotos.length}</button>` : ""}
          <button class="link-btn danger" data-acao="excluir" data-id="${v.id}">excluir</button>
        </td>
      </tr>`;
    })
    .join("");
  tbody.querySelectorAll("[data-acao]").forEach((btn) => {
    const registro = lavagensCache.find((v) => String(v.id) === btn.dataset.id);
    btn.addEventListener("click", () => (btn.dataset.acao === "fotos" ? verFotos(registro) : excluirLavagem(registro)));
  });
}

async function excluirLavagem(v) {
  if (!confirm(`Excluir o registro do veículo ${v.placa} (${dataHora(v.chegada_em)})${v.fotos.length ? " e as fotos dele" : ""}? Não dá para desfazer.`)) return;
  if (v.fotos.length) {
    const { error } = await db.storage.from("op_fotos").remove(v.fotos);
    if (error) return alert("Erro ao apagar as fotos: " + error.message);
  }
  const { error } = await db.from("op_lavagens").delete().eq("id", v.id);
  if (error) return alert("Erro ao excluir: " + error.message);
  loadLavagens();
}

// As fotos só são baixadas quando alguém pede para ver (economiza a cota).
function verFotos(v) {
  const dialogo = document.createElement("dialog");
  dialogo.className = "dialogo-fotos";
  const imagens = v.fotos
    .map((caminho) => {
      const url = db.storage.from("op_fotos").getPublicUrl(caminho).data.publicUrl;
      return `<a href="${escapeHtml(url)}" target="_blank" rel="noopener"><img src="${escapeHtml(url)}" alt="Foto do veículo ${escapeHtml(v.placa)}"></a>`;
    })
    .join("");
  dialogo.innerHTML = `
    <h3>${escapeHtml(v.placa)} · ${dataHora(v.chegada_em)}</h3>
    ${v.observacao ? `<p>${escapeHtml(v.observacao)}</p>` : ""}
    <div class="grade-fotos">${imagens}</div>
    <button type="button" class="btn secondary">Fechar</button>`;
  dialogo.querySelector("button").addEventListener("click", () => {
    dialogo.close();
    dialogo.remove();
  });
  dialogo.addEventListener("close", () => dialogo.remove());
  document.body.appendChild(dialogo);
  dialogo.showModal();
}

async function loadFotos() {
  const tbody = document.querySelector("#tbl-fotos tbody");
  const busca = placaBuscada("fotos-busca");
  tbody.innerHTML = '<tr><td colspan="5">Carregando…</td></tr>';
  try {
    let consulta = db.from("op_lavagens").select("*").eq("setor_id", setorSelecionadoId).neq("fotos", "{}");
    if (busca) consulta = consulta.ilike("placa", `%${busca}%`);
    const { data, error } = await comTimeout(consulta.order("chegada_em", { ascending: false }).limit(60));
    if (error) throw new Error(error.message);
    if (!data.length) {
      tbody.innerHTML = `<tr><td colspan="5">${busca ? "Nenhuma foto para essa placa." : "Nenhuma foto registrada ainda."}</td></tr>`;
      return;
    }
    tbody.innerHTML = data
      .map(
        (v) => `
      <tr>
        <td><strong>${escapeHtml(v.placa)}</strong> <span class="muted">${escapeHtml(v.tipo_veiculo)}</span></td>
        <td>${new Date(v.chegada_em).toLocaleDateString("pt-BR")} ${dataHora(v.chegada_em).slice(-5)}</td>
        <td>${escapeHtml(v.lavador || "—")}</td>
        <td class="observacao">${escapeHtml(v.observacao || "—")}</td>
        <td><button class="link-btn" data-id="${v.id}">ver ${v.fotos.length} foto(s)</button></td>
      </tr>`
      )
      .join("");
    tbody.querySelectorAll("button").forEach((btn) => {
      btn.addEventListener("click", () => verFotos(data.find((v) => String(v.id) === btn.dataset.id)));
    });
  } catch (e) {
    tbody.innerHTML = `<tr><td colspan="5">${escapeHtml(erroLavagem(e))}</td></tr>`;
  }
}

async function copiarLinkLavagem(botao, tipo) {
  if (!linksLavagem) return;
  try {
    await navigator.clipboard.writeText(linksLavagem[tipo]);
    const original = botao.textContent;
    botao.textContent = "Copiado!";
    setTimeout(() => (botao.textContent = original), 2000);
  } catch {
    prompt("Copie o link:", linksLavagem[tipo]);
  }
}

document.getElementById("btn-lav-copiar").addEventListener("click", (e) => copiarLinkLavagem(e.currentTarget, "lavador"));
document.getElementById("btn-lav-copiar-fila").addEventListener("click", (e) => copiarLinkLavagem(e.currentTarget, "fila"));
document.getElementById("btn-lav-imprimir-qr").addEventListener("click", () => {
  if (linksLavagem) imprimirArea("imprimir-qr-lavagem-area");
});
document.getElementById("btn-lav-imprimir-qr-lavador").addEventListener("click", () => {
  if (linksLavagem) imprimirArea("imprimir-qr-lavador-area");
});
document.getElementById("lav-mes-painel").addEventListener("change", loadLavagens);
document.getElementById("btn-lav-atualizar").addEventListener("click", loadLavagens);
document.getElementById("lav-busca").addEventListener("input", renderLavagens);
document.getElementById("lav-dia").addEventListener("change", (e) => {
  const inputMes = document.getElementById("lav-mes-painel");
  const mes = e.target.value.slice(0, 7);
  if (!mes || mes === inputMes.value) return renderLavagens();
  inputMes.value = mes; // dia de outro mês: busca os registros dele
  loadLavagens();
});
document.getElementById("btn-lav-hoje").addEventListener("click", () => {
  document.getElementById("lav-dia").value = hojeISO();
  document.getElementById("lav-mes-painel").value = hojeISO().slice(0, 7);
  loadLavagens();
});
document.getElementById("btn-lav-aberto").addEventListener("click", () => {
  soEmAbertoLavagens = !soEmAbertoLavagens;
  renderLavagens();
});
document.getElementById("btn-lav-mes-todo").addEventListener("click", () => {
  document.getElementById("lav-dia").value = "";
  renderLavagens();
});
document.getElementById("btn-fotos-buscar").addEventListener("click", loadFotos);
document.getElementById("fotos-busca").addEventListener("keydown", (e) => {
  if (e.key === "Enter") loadFotos();
});

// ---------- relatório de lavagens (por motorista, veículo, setor...) ----------
const motoristaDe = (v) => v.solicitante.split(" · ")[0];
const setorDe = (v) => v.solicitante.split(" · ").slice(1).join(" · ");
const dataBR = (iso) => new Date(iso).toLocaleDateString("pt-BR");
const textoDuracao = (m) => (m == null ? "—" : textoMinutos(m));

// Cada agrupamento: [nome mostrado, valor usado para agrupar].
const AGRUPAMENTOS_RELATORIO = {
  motorista: ["Motorista", motoristaDe],
  placa: ["Veículo (placa)", (v) => v.placa],
  setor: ["Setor", setorDe],
  lavador: ["Lavador", (v) => v.lavador || ""],
  tipo: ["Tipo de veículo", (v) => v.tipo_veiculo],
  dia: ["Dia", (v) => dataBR(v.chegada_em)],
};

// Hora simples quando é no mesmo dia da chegada; senão data e hora.
function horaRelatorio(iso, chegada) {
  if (!iso) return "—";
  const d = new Date(iso);
  return d.toDateString() === new Date(chegada).toDateString() ? d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) : dataHora(iso);
}

// Colunas do detalhe: [grupo ao qual corresponde (some quando agrupa por ela), título, valor].
const COLUNAS_RELATORIO = [
  ["dia", "Data", (v) => dataBR(v.chegada_em)],
  ["placa", "Placa", (v) => v.placa + (v.preferencial ? ` (${v.preferencial})` : "")],
  ["tipo", "Tipo", (v) => v.tipo_veiculo],
  ["motorista", "Motorista", motoristaDe],
  ["setor", "Setor", (v) => setorDe(v) || "—"],
  ["lavador", "Lavador", (v) => v.lavador || "—"],
  [null, "Chegada", (v) => horaRelatorio(v.chegada_em, v.chegada_em)],
  [null, "Início", (v) => horaRelatorio(v.inicio_em, v.chegada_em)],
  [null, "Término", (v) => horaRelatorio(v.fim_em, v.chegada_em)],
  [null, "Espera", (v) => textoDuracao(minutosEntre(v.chegada_em, v.inicio_em))],
  [null, "Lavagem", (v) => textoDuracao(minutosEntre(v.inicio_em, v.fim_em))],
];

const COLUNAS_BUSCA_RELATORIO = "placa,tipo_veiculo,solicitante,preferencial,chegada_em,inicio_em,fim_em,lavador";
let relatorioAtual = null; // o que foi gerado, para imprimir ou baixar

function limitesDoDia(iso, soma = 0) {
  const [a, m, d] = iso.split("-").map(Number);
  return new Date(a, m - 1, d + soma).toISOString();
}

function estatisticaDoGrupo(itens) {
  const total = itens.reduce((soma, v) => soma + (minutosEntre(v.inicio_em, v.fim_em) || 0), 0);
  return {
    espera: textoTempoMedio(itens, "chegada_em", "inicio_em"),
    lavagem: textoTempoMedio(itens, "inicio_em", "fim_em"),
    total: textoMinutos(total),
  };
}

function htmlRelatorioLavagens(r) {
  const plural = (n, s, p) => `${n} ${n === 1 ? s : p}`;
  const geral = estatisticaDoGrupo(r.registros);
  const cabecalho = `
    <h2>Relatório de lavagens por ${escapeHtml(r.rotulo.toLowerCase())}</h2>
    <p class="muted">${escapeHtml(r.setor)} · período de ${r.de.split("-").reverse().join("/")} a ${r.ate.split("-").reverse().join("/")}
      · só lavagens concluídas, pela data de chegada · gerado em ${new Date().toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}</p>`;
  if (!r.registros.length) return `${cabecalho}<p>Nenhuma lavagem concluída no período.</p>`;
  const resumo = `
    <p><strong>${plural(r.registros.length, "lavagem", "lavagens")}</strong> em ${plural(r.grupos.length, "grupo", "grupos")}
      · espera média ${geral.espera} · lavagem média ${geral.lavagem} · tempo total de lavagem ${geral.total}</p>
    <div class="table-wrap"><table class="rel-resumo">
      <thead><tr><th>${escapeHtml(r.rotulo)}</th><th>Lavagens</th><th>% do total</th><th>Espera média</th><th>Lavagem média</th><th>Tempo total</th></tr></thead>
      <tbody>${r.grupos
        .map((g) => {
          const e = estatisticaDoGrupo(g.itens);
          return `<tr><td>${escapeHtml(g.nome)}</td><td>${g.itens.length}</td><td>${numeroBR((g.itens.length / r.registros.length) * 100)}%</td><td>${e.espera}</td><td>${e.lavagem}</td><td>${e.total}</td></tr>`;
        })
        .join("")}</tbody>
    </table></div>`;
  const colunas = COLUNAS_RELATORIO.filter(([chave]) => chave !== r.agrupar);
  const detalhes = r.grupos
    .map((g) => {
      const e = estatisticaDoGrupo(g.itens);
      return `
    <section class="rel-grupo">
      <h3>${escapeHtml(g.nome)} <span class="muted">· ${plural(g.itens.length, "lavagem", "lavagens")} · espera média ${e.espera} · lavagem média ${e.lavagem}</span></h3>
      <div class="table-wrap"><table class="rel-detalhe">
        <thead><tr>${colunas.map(([, titulo]) => `<th>${titulo}</th>`).join("")}</tr></thead>
        <tbody>${g.itens.map((v) => `<tr>${colunas.map(([, , valor]) => `<td>${escapeHtml(valor(v))}</td>`).join("")}</tr>`).join("")}</tbody>
      </table></div>
    </section>`;
    })
    .join("");
  return cabecalho + resumo + detalhes;
}

async function gerarRelatorioLavagens() {
  const aviso = document.getElementById("rel-aviso");
  const area = document.getElementById("lav-relatorio-area");
  const de = document.getElementById("rel-de").value;
  const ate = document.getElementById("rel-ate").value;
  const agrupar = document.getElementById("rel-agrupar").value;
  aviso.textContent = "";
  if (!de || !ate) return (aviso.textContent = "Escolha as datas do período.");
  if (de > ate) return (aviso.textContent = "A data inicial é depois da data final.");
  const botao = document.getElementById("btn-rel-gerar");
  botao.disabled = true;
  relatorioAtual = null;
  document.getElementById("rel-acoes").classList.add("hidden");
  area.innerHTML = '<p class="muted">Gerando o relatório…</p>';
  try {
    const registros = await buscarLavagens(limitesDoDia(de), limitesDoDia(ate, 1), COLUNAS_BUSCA_RELATORIO, "concluida");
    const [rotulo, chave] = AGRUPAMENTOS_RELATORIO[agrupar];
    const grupos = agruparPorNome(registros, chave);
    // Dentro de cada grupo, em ordem de chegada; os dias em ordem de calendário.
    grupos.forEach((g) => g.itens.sort((a, b) => (a.chegada_em < b.chegada_em ? -1 : 1)));
    if (agrupar === "dia") grupos.sort((a, b) => (a.itens[0].chegada_em < b.itens[0].chegada_em ? -1 : 1));
    const setor = setoresCache.find((s) => String(s.id) === String(setorSelecionadoId))?.nome || "";
    relatorioAtual = { agrupar, rotulo, de, ate, setor, registros, grupos };
    area.innerHTML = htmlRelatorioLavagens(relatorioAtual);
    document.getElementById("rel-acoes").classList.toggle("hidden", !registros.length);
  } catch (e) {
    area.innerHTML = "";
    aviso.textContent = erroLavagem(e);
  } finally {
    botao.disabled = false;
  }
}

// Planilha para Excel: ponto e vírgula, acentos preservados (BOM). Nomes
// vêm de formulário público: texto que começa com = + - @ ganha um apóstrofo
// para o Excel não tratar como fórmula.
function baixarPlanilhaRelatorio() {
  const r = relatorioAtual;
  if (!r) return;
  const celula = (valor) => {
    let texto = String(valor ?? "");
    if (/^[=+\-@\t\r]/.test(texto)) texto = "'" + texto;
    return `"${texto.replace(/"/g, '""')}"`;
  };
  const completo = (iso) => (iso ? new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "");
  const cabecalho = [`Grupo (${r.rotulo})`, "Data", "Placa", "Tipo", "Preferencial", "Motorista", "Setor", "Lavador", "Chegada", "Início", "Término", "Espera (min)", "Lavagem (min)"];
  const linhas = r.grupos.flatMap((g) =>
    g.itens.map((v) => [
      g.nome, dataBR(v.chegada_em), v.placa, v.tipo_veiculo, v.preferencial || "", motoristaDe(v), setorDe(v), v.lavador || "",
      completo(v.chegada_em), completo(v.inicio_em), completo(v.fim_em),
      minutosEntre(v.chegada_em, v.inicio_em) ?? "", minutosEntre(v.inicio_em, v.fim_em) ?? "",
    ])
  );
  const csv = "﻿" + [cabecalho, ...linhas].map((l) => l.map(celula).join(";")).join("\r\n");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  link.download = `lavagens-por-${r.agrupar}-${r.de}-a-${r.ate}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function limparRelatorioLavagens() {
  relatorioAtual = null;
  document.getElementById("lav-relatorio-area").innerHTML = "";
  document.getElementById("rel-acoes").classList.add("hidden");
  document.getElementById("rel-aviso").textContent = "";
}

document.getElementById("btn-lav-relatorio").addEventListener("click", (e) => {
  const cartao = document.getElementById("lav-relatorio-card");
  const abrir = cartao.classList.contains("hidden");
  cartao.classList.toggle("hidden", !abrir);
  e.currentTarget.setAttribute("aria-expanded", String(abrir));
  if (!abrir) return;
  // Começa pelo que está na tela: o dia escolhido ou o mês inteiro.
  const dia = document.getElementById("lav-dia").value;
  const [ano, mes] = document.getElementById("lav-mes-painel").value.split("-").map(Number);
  const pad = (n) => String(n).padStart(2, "0");
  document.getElementById("rel-de").value = dia || `${ano}-${pad(mes)}-01`;
  document.getElementById("rel-ate").value = dia || `${ano}-${pad(mes)}-${pad(new Date(ano, mes, 0).getDate())}`;
  cartao.scrollIntoView({ block: "nearest" });
});
document.getElementById("btn-rel-gerar").addEventListener("click", gerarRelatorioLavagens);
document.getElementById("btn-rel-imprimir").addEventListener("click", () => {
  if (relatorioAtual) imprimirArea("lav-relatorio-area");
});
document.getElementById("btn-rel-csv").addEventListener("click", baixarPlanilhaRelatorio);

// ---------- indicadores do lavador ----------
const SEM_NOME = "Não informado";
let pedidoIndicadores = 0;

function mediaDe(valores) {
  const validos = valores.filter((v) => v != null);
  return validos.length ? validos.reduce((a, b) => a + b, 0) / validos.length : null;
}

function textoTempoMedio(registros, de, ate) {
  const media = mediaDe(registros.map((v) => minutosEntre(v[de], v[ate])));
  return media == null ? "—" : textoMinutos(Math.round(media));
}

function numeroBR(n) {
  return n.toLocaleString("pt-BR", { maximumFractionDigits: 1 });
}

// "joão  silva" e "Joao Silva" são a mesma pessoa; vale a grafia mais recente.
function agruparPorNome(registros, nomeDe) {
  const grupos = new Map();
  for (const v of registros) {
    const nome = nomeDe(v).trim().replace(/\s+/g, " ") || SEM_NOME;
    const chave = nome.normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase();
    if (!grupos.has(chave)) grupos.set(chave, { nome, itens: [] });
    grupos.get(chave).itens.push(v);
  }
  return [...grupos.values()].sort((a, b) => b.itens.length - a.itens.length || a.nome.localeCompare(b.nome, "pt-BR"));
}

// Média de lavagens por pessoa (ou setor), sem contar quem não foi informado.
function mediaPorGrupo(grupos) {
  const informados = grupos.filter((g) => g.nome !== SEM_NOME);
  const total = informados.reduce((soma, g) => soma + g.itens.length, 0);
  return { quantos: informados.length, media: informados.length ? numeroBR(total / informados.length) : "—" };
}

function preencherTabelaIndicador(idTabela, grupos, colunas) {
  const maior = Math.max(1, ...grupos.map((g) => g.itens.length));
  document.querySelector(`#${idTabela} tbody`).innerHTML = grupos.length
    ? grupos
        .map(
          (g) => `
      <tr>
        <td>${escapeHtml(g.nome)}</td>
        <td><div class="ind-barra-linha"><span class="ind-trilho"><span class="ind-barra" style="width:${(g.itens.length / maior) * 100}%"></span></span><span>${g.itens.length}</span></div></td>
        ${colunas(g).map((c) => `<td>${c}</td>`).join("")}
      </tr>`
        )
        .join("")
    : '<tr><td colspan="5">Nenhuma lavagem concluída no período.</td></tr>';
}

function renderIndicadores(registros) {
  const concluidas = registros.filter((v) => v.status === "concluida");
  // A espera termina no início: já vale para quem ainda está sendo lavado.
  const iniciadas = registros.filter((v) => v.inicio_em && (v.status === "lavando" || v.status === "concluida"));
  // "solicitante" é gravado como "Motorista · Setor"; registros antigos têm um texto só.
  const lavadores = agruparPorNome(concluidas, (v) => v.lavador || "");
  const motoristas = agruparPorNome(concluidas, (v) => v.solicitante.split(" · ")[0]);
  const setores = agruparPorNome(concluidas, (v) => v.solicitante.split(" · ").slice(1).join(" · "));
  const dias = (itens) => new Set(itens.map((v) => new Date(v.fim_em).toDateString())).size;

  const cartao = (valor, rotulo, detalhe) =>
    `<div class="resumo-card"><div class="resumo-num">${valor}</div><div class="resumo-label">${rotulo}</div>${detalhe ? `<div class="resumo-sub">${detalhe}</div>` : ""}</div>`;
  const porGrupo = (grupos, rotulo, singular, plural) => {
    const { quantos, media } = mediaPorGrupo(grupos);
    return cartao(media, rotulo, `${quantos} ${quantos === 1 ? singular : plural}`);
  };
  const preferenciais = iniciadas.filter((v) => v.preferencial);
  const demais = iniciadas.filter((v) => !v.preferencial);
  const totalDias = dias(concluidas);

  document.getElementById("ind-cards").innerHTML = [
    cartao(
      textoTempoMedio(iniciadas, "chegada_em", "inicio_em"),
      "Espera média até iniciar",
      `preferenciais ${textoTempoMedio(preferenciais, "chegada_em", "inicio_em")} · demais ${textoTempoMedio(demais, "chegada_em", "inicio_em")}`
    ),
    cartao(textoTempoMedio(concluidas, "inicio_em", "fim_em"), "Tempo médio de lavagem", ""),
    cartao(
      concluidas.length,
      "Lavagens concluídas",
      totalDias ? `${numeroBR(concluidas.length / totalDias)} por dia, em ${totalDias} ${totalDias === 1 ? "dia" : "dias"}` : ""
    ),
    porGrupo(lavadores, "Média de lavagens por lavador", "lavador", "lavadores"),
    porGrupo(motoristas, "Média de lavagens por motorista", "motorista", "motoristas"),
    porGrupo(setores, "Média de lavagens por setor", "setor", "setores"),
  ].join("");

  preencherTabelaIndicador("tbl-ind-lavador", lavadores, (g) => [
    dias(g.itens),
    numeroBR(g.itens.length / dias(g.itens)),
    textoTempoMedio(g.itens, "inicio_em", "fim_em"),
  ]);
  const porSolicitante = (g) => [
    `${numeroBR((g.itens.length / concluidas.length) * 100)}%`,
    textoTempoMedio(g.itens, "chegada_em", "inicio_em"),
    textoTempoMedio(g.itens, "inicio_em", "fim_em"),
  ];
  preencherTabelaIndicador("tbl-ind-motorista", motoristas, porSolicitante);
  preencherTabelaIndicador("tbl-ind-setor", setores, porSolicitante);
}

// Lavagens concluídas em cada um dos 12 meses que terminam no mês de "Até".
// Pede só a contagem de cada mês, sem baixar os registros (poupa a cota).
function contarLavagensPorMes(ateISO) {
  const [ano, mes] = ateISO.split("-").map(Number);
  return Promise.all(
    Array.from({ length: 12 }, async (_, i) => {
      const inicio = new Date(ano, mes - 12 + i, 1);
      const fim = new Date(ano, mes - 11 + i, 1);
      const { count, error } = await comTimeout(
        db.from("op_lavagens").select("id", { count: "exact", head: true }).eq("setor_id", setorSelecionadoId)
          .eq("status", "concluida").gte("chegada_em", inicio.toISOString()).lt("chegada_em", fim.toISOString())
      );
      if (error) throw new Error(error.message || "não foi possível contar as lavagens.");
      return { inicio, total: count || 0 };
    })
  );
}

function renderGraficoMeses(meses) {
  const maior = Math.max(1, ...meses.map((m) => m.total));
  const total = meses.reduce((soma, m) => soma + m.total, 0);
  const porExtenso = (d) => d.toLocaleDateString("pt-BR", { month: "long", year: "numeric" });
  const colunas = meses.map(({ inicio, total: n }, i) => {
    const mes = inicio.toLocaleDateString("pt-BR", { month: "short" }).replace(".", "");
    // O ano aparece na primeira coluna e em cada janeiro.
    const ano = i === 0 || inicio.getMonth() === 0 ? inicio.getFullYear() : "";
    return `
      <li class="coluna" title="${porExtenso(inicio)}: ${n} ${n === 1 ? "lavagem" : "lavagens"}">
        <span class="coluna-area"><span class="coluna-valor${n ? "" : " zero"}">${n}</span>${n ? `<span class="coluna-barra" style="--p:${n / maior}"></span>` : ""}</span>
        <span class="coluna-mes">${mes}<small>${ano}</small></span>
      </li>`;
  });
  document.getElementById("ind-grafico").innerHTML = `
    <p class="muted">Lavagens concluídas nos 12 meses até ${porExtenso(meses[meses.length - 1].inicio)} · total: ${total}</p>
    <ol class="grafico-colunas">${colunas.join("")}</ol>
    <details>
      <summary>Ver em tabela</summary>
      <table>
        <thead><tr><th>Mês</th><th>Lavagens</th></tr></thead>
        <tbody>${meses.map((m) => `<tr><td>${porExtenso(m.inicio)}</td><td>${m.total}</td></tr>`).join("")}</tbody>
      </table>
    </details>`;
}

async function loadGraficoMeses(pedido, ateISO) {
  const area = document.getElementById("ind-grafico");
  area.innerHTML = '<p class="muted">Carregando…</p>';
  try {
    const meses = await contarLavagensPorMes(ateISO);
    if (pedido === pedidoIndicadores) renderGraficoMeses(meses);
  } catch (e) {
    if (pedido === pedidoIndicadores) area.innerHTML = `<p class="feedback error">${escapeHtml(erroLavagem(e))}</p>`;
  }
}

function limparIndicadores(texto) {
  document.getElementById("ind-cards").innerHTML = "";
  document.querySelectorAll(".tbl-indicadores tbody").forEach((t) => (t.innerHTML = `<tr><td colspan="5">${texto}</td></tr>`));
}

async function loadIndicadores() {
  const pedido = ++pedidoIndicadores;
  const aviso = document.getElementById("ind-aviso");
  const inputDe = document.getElementById("ind-de");
  const inputAte = document.getElementById("ind-ate");
  preencherPeriodoPadrao(inputDe, `${hojeISO().slice(0, 7)}-01`);
  preencherPeriodoPadrao(inputAte, hojeISO());
  aviso.textContent = "";
  limparIndicadores("Carregando…");
  loadGraficoMeses(pedido, inputAte.value); // em paralelo com o resto da aba
  const dia =(iso, soma) => {
    const [a, m, d] = iso.split("-").map(Number);
    return new Date(a, m - 1, d + soma).toISOString();
  };
  try {
    if (inputDe.value > inputAte.value) throw new Error("A data inicial é depois da data final.");
    const registros = await buscarLavagens(dia(inputDe.value, 0), dia(inputAte.value, 1));
    // Só vale o pedido mais recente (o setor ou as datas podem ter mudado).
    if (pedido === pedidoIndicadores) renderIndicadores(registros);
  } catch (e) {
    if (pedido !== pedidoIndicadores) return;
    aviso.textContent = erroLavagem(e);
    limparIndicadores("—");
  }
}

["ind-de", "ind-ate"].forEach((id) => document.getElementById(id).addEventListener("change", loadIndicadores));
document.getElementById("btn-ind-atualizar").addEventListener("click", loadIndicadores);

// ---------- cadastros: funcionarios ----------
document.getElementById("form-funcionario").addEventListener("submit", async (e) => {
  e.preventDefault();
  const nome = document.getElementById("func-nome").value.trim();
  const cargo = document.getElementById("func-cargo").value.trim();
  if (!nome) return;
  const setorId = Number(document.getElementById("func-setor").value);
  if (!setorId) return alert("Selecione um setor.");
  const { error } = await db.from("op_funcionarios").insert({ nome, cargo, setor_id: setorId });
  if (error) return alert("Erro ao adicionar funcionário: " + error.message);
  document.getElementById("func-nome").value = "";
  document.getElementById("func-cargo").value = "";
  await refreshCadastros();
});

function renderListaFuncionarios() {
  const ul = document.getElementById("lista-funcionarios");
  const ativosSetores = setoresCache.filter((s) => s.ativo);
  ul.innerHTML = funcionariosCache
    .map(
      (f) => `
    <li class="${f.ativo ? "" : "inativo"}">
      <span>${escapeHtml(f.nome)}${f.cargo ? ` <span class="muted">· ${escapeHtml(f.cargo)}</span>` : ""}</span>
      <span>
        ${
          ativosSetores.length > 1
            ? `<select class="link-btn-select" data-id="${f.id}" data-acao="mudar-setor">${ativosSetores
                .map((s) => `<option value="${s.id}" ${String(s.id) === String(f.setor_id) ? "selected" : ""}>${escapeHtml(s.nome)}</option>`)
                .join("")}</select>`
            : ""
        }
        <button class="link-btn" data-id="${f.id}" data-ativo="${f.ativo ? 1 : 0}">${f.ativo ? "desativar" : "reativar"}</button>
      </span>
    </li>`
    )
    .join("");
  ul.querySelectorAll('[data-acao="mudar-setor"]').forEach((sel) => {
    sel.addEventListener("change", async () => {
      await db.from("op_funcionarios").update({ setor_id: Number(sel.value) }).eq("id", sel.dataset.id);
      await refreshCadastros();
    });
  });
  ul.querySelectorAll(".link-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const novoAtivo = btn.dataset.ativo !== "1";
      await db.from("op_funcionarios").update({ ativo: novoAtivo }).eq("id", btn.dataset.id);
      await refreshCadastros();
    });
  });
}

// ---------- cadastros: categorias ----------
document.getElementById("form-categoria").addEventListener("submit", async (e) => {
  e.preventDefault();
  const nome = document.getElementById("cat-nome").value.trim();
  if (!nome) return;
  const { error } = await db.from("op_categorias").insert({ nome });
  if (error) return alert("Erro ao adicionar categoria: " + error.message);
  document.getElementById("cat-nome").value = "";
  await refreshCadastros();
});

function renderListaCategorias() {
  const ul = document.getElementById("lista-categorias");
  ul.innerHTML = categoriasCache
    .map(
      (c) => `
    <li class="${c.ativo ? "" : "inativo"}">
      <span>${escapeHtml(c.nome)}</span>
      <button class="link-btn" data-id="${c.id}" data-ativo="${c.ativo ? 1 : 0}">${c.ativo ? "desativar" : "reativar"}</button>
    </li>`
    )
    .join("");
  ul.querySelectorAll(".link-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const novoAtivo = btn.dataset.ativo !== "1";
      await db.from("op_categorias").update({ ativo: novoAtivo }).eq("id", btn.dataset.id);
      await refreshCadastros();
    });
  });
}

// ---------- cadastros: usuários (admin) ----------
let perfisCache = [];

async function loadPerfis() {
  if (!souAdmin()) {
    perfisCache = [];
    return;
  }
  const { data, error } = await comTimeout(db.from("op_perfis").select("*").order("role").order("nome"));
  if (error) throw new Error(error.message);
  const { data: vinculos, error: errVinculos } = await comTimeout(db.from("op_perfis_setores").select("*"));
  if (errVinculos) throw new Error(errVinculos.message);
  perfisCache = data.map((p) => ({
    ...p,
    setorIds: vinculos.filter((v) => v.user_id === p.user_id).map((v) => v.setor_id),
  }));
}

function renderListaPerfis() {
  const ul = document.getElementById("lista-usuarios");
  const ativosSetores = setoresCache.filter((s) => s.ativo);
  ul.innerHTML = perfisCache
    .map((p) => {
      if (p.role === "admin") {
        return `
    <li>
      <span>${escapeHtml(p.nome)} <span class="muted">· admin</span></span>
      <button class="link-btn danger" data-acao="remover" data-id="${p.user_id}">remover acesso</button>
    </li>`;
      }
      const opts = ativosSetores
        .map((s) => `<option value="${s.id}" ${p.setorIds.includes(s.id) ? "selected" : ""}>${escapeHtml(s.nome)}</option>`)
        .join("");
      return `
    <li class="perfil-lider">
      <div class="perfil-lider-nome">${escapeHtml(p.nome)} <span class="muted">· líder</span></div>
      <select class="perfil-setor-select" data-id="${p.user_id}" multiple size="4">${opts}</select>
      <div class="perfil-lider-acoes">
        <button class="link-btn" data-acao="salvar-setores" data-id="${p.user_id}">salvar setores</button>
        <button class="link-btn danger" data-acao="remover" data-id="${p.user_id}">remover acesso</button>
      </div>
    </li>`;
    })
    .join("");

  ul.querySelectorAll('[data-acao="remover"]').forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!confirm("Remover o acesso desse usuário ao painel? A conta de login continua existindo no Supabase, só perde a permissão.")) return;
      await db.from("op_perfis_setores").delete().eq("user_id", btn.dataset.id);
      await db.from("op_perfis").delete().eq("user_id", btn.dataset.id);
      await loadPerfis();
      renderListaPerfis();
    });
  });

  ul.querySelectorAll('[data-acao="salvar-setores"]').forEach((btn) => {
    btn.addEventListener("click", async () => {
      const uid = btn.dataset.id;
      const sel = ul.querySelector(`.perfil-setor-select[data-id="${uid}"]`);
      const setorIds = Array.from(sel.selectedOptions).map((o) => Number(o.value));
      if (setorIds.length === 0) return alert("Selecione pelo menos um setor.");
      await db.from("op_perfis_setores").delete().eq("user_id", uid);
      const { error } = await db.from("op_perfis_setores").insert(setorIds.map((setor_id) => ({ user_id: uid, setor_id })));
      if (error) return alert("Erro ao salvar setores: " + error.message);
      await loadPerfis();
      renderListaPerfis();
    });
  });
}

document.getElementById("usu-role").addEventListener("change", (e) => {
  document.getElementById("usu-setor").closest("label").classList.toggle("hidden", e.target.value === "admin");
});

document.getElementById("form-usuario").addEventListener("submit", async (e) => {
  e.preventDefault();
  const uid = document.getElementById("usu-uid").value.trim();
  const nome = document.getElementById("usu-nome").value.trim();
  const role = document.getElementById("usu-role").value;
  const setorIds = Array.from(document.getElementById("usu-setor").selectedOptions).map((o) => Number(o.value));
  if (!uid || !nome) return;
  if (role === "lider" && setorIds.length === 0) return alert("Selecione ao menos um setor para o líder.");

  // Se o UID já tem perfil (líder existente), não recria — só adiciona os
  // setores novos marcados, mantendo os que já tinha. Assim dá pra dar mais
  // setores a um líder repetindo o UID dele aqui com os setores extras.
  const jaExiste = perfisCache.some((p) => p.user_id === uid);
  if (!jaExiste) {
    const { error } = await db.from("op_perfis").insert({ user_id: uid, nome, role });
    if (error) return alert("Erro ao adicionar usuário: " + error.message);
  }
  if (role === "lider" && setorIds.length) {
    const { error: errVinculos } = await db
      .from("op_perfis_setores")
      .upsert(setorIds.map((setor_id) => ({ user_id: uid, setor_id })), { onConflict: "user_id,setor_id" });
    if (errVinculos) return alert((jaExiste ? "Erro ao adicionar setores: " : "Usuário criado, mas erro ao vincular setores: ") + errVinculos.message);
  }
  document.getElementById("usu-uid").value = "";
  document.getElementById("usu-nome").value = "";
  document.getElementById("usu-role").value = "lider";
  await loadPerfis();
  renderListaPerfis();
});

async function refreshCadastros() {
  await Promise.all([loadFuncionarios(), loadCategorias()]);
  if (souAdmin()) await loadPerfis();
  atualizarSelectsCadastro();
  renderListaFuncionarios();
  renderListaCategorias();
  if (souAdmin()) renderListaPerfis();
}

// ---------- dados do app (chamado só depois do login) ----------
async function iniciarDadosApp() {
  try {
    await loadSetores();
    renderListaSetores();
    await refreshCadastros();
  } catch (e) {
    console.warn("Erro ao carregar cadastros:", e.message);
  }
  await loadPainel();
}
