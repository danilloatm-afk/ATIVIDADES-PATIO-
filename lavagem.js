// Tela do lavador: vê a fila, inicia e conclui cada lavagem, fotografa o
// estado do veículo e inclui quem chegou sem ler o QR code.
const token = new URLSearchParams(location.search).get("l") || "";
const LS_LAVADOR = "op_lavagem_lavador";
const MAX_FOTOS = 4;
// Foto reduzida antes do envio: suficiente para ver avarias sem estourar a
// cota de armazenamento do Supabase.
const LADO_MAXIMO_FOTO = 1200;
const QUALIDADE_FOTO = 0.65;

let estadoAtual = null;
let ocupado = false;
let veiculoDasFotos = null;
const observacoes = {}; // texto digitado e ainda não salvo, por veículo

function novoId() {
  if (window.crypto?.randomUUID) return crypto.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx".replace(/x/g, () => Math.floor(Math.random() * 16).toString(16));
}

function reduzirFoto(arquivo) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(arquivo);
    const img = new Image();
    const falhar = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Não foi possível ler essa foto."));
    };
    img.onload = () => {
      const escala = Math.min(1, LADO_MAXIMO_FOTO / Math.max(img.naturalWidth, img.naturalHeight));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(img.naturalWidth * escala));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * escala));
      canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
      canvas.toBlob(
        (blob) => {
          if (!blob) return falhar();
          URL.revokeObjectURL(url);
          resolve(blob);
        },
        "image/jpeg",
        QUALIDADE_FOTO
      );
    };
    img.onerror = falhar;
    img.src = url;
  });
}

// Envia a foto com até 3 tentativas (sinal de celular costuma oscilar).
async function enviarFoto(blob) {
  const destino = `lavagens/${novoId()}.jpg`;
  let ultimoErro = null;
  for (let tentativa = 1; tentativa <= 3; tentativa++) {
    try {
      const { error } = await db.storage
        .from("op_fotos")
        .upload(destino, await blob.arrayBuffer(), { contentType: "image/jpeg", cacheControl: "31536000" });
      // "Já existe" = uma tentativa anterior chegou, só a resposta se perdeu.
      if (!error || /already exists|duplicate/i.test(error.message)) return destino;
      ultimoErro = error;
    } catch (e) {
      ultimoErro = e;
    }
    if (tentativa < 3) await new Promise((r) => setTimeout(r, tentativa * 2000));
  }
  throw new Error("Não foi possível enviar a foto: " + ultimoErro.message);
}

function avisar(texto, tipo) {
  const el = document.getElementById("lav-feedback");
  el.textContent = texto;
  el.className = "feedback" + (tipo ? " " + tipo : "");
}

function nomeLavador() {
  return document.getElementById("lav-nome").value.trim();
}

async function acao(id, tipo, extras = {}) {
  const { error } = await db.rpc("op_lavador_acao", {
    p_token: token,
    p_id: id,
    p_acao: tipo,
    p_lavador: extras.lavador ?? null,
    p_observacao: extras.observacao ?? null,
    p_fotos: extras.fotos ?? null,
    p_preferencial: extras.preferencial ?? null,
  });
  if (error) throw new Error(error.message);
}

// Executa uma ação sem permitir toque duplo, e atualiza a tela depois.
async function executar(fn, sucesso) {
  if (ocupado) return;
  ocupado = true;
  container.classList.add("ocupado");
  try {
    await fn();
    avisar(sucesso || "", "success");
  } catch (e) {
    avisar("Erro: " + e.message, "error");
  } finally {
    ocupado = false;
    container.classList.remove("ocupado");
    await atualizar();
  }
}

function cartao(v, posicao) {
  const lavando = v.status === "lavando";
  const obs = observacoes[v.id] ?? v.observacao;
  return `
    <div class="fila-cartao ${lavando ? "lavando" : ""}" data-id="${v.id}">
      <div><strong>${lavando ? "🚿" : posicao + "º"} ${escapeHtml(v.placa)}</strong> · ${escapeHtml(v.tipo_veiculo)} · ${escapeHtml(v.solicitante)}</div>
      <div>${seloPreferencial(v.preferencial)}</div>
      <div class="muted">Chegou ${hora(v.chegada_em)}${
        lavando ? ` · início ${hora(v.inicio_em)} (${duracao(v.inicio_em)}) · ${escapeHtml(v.lavador)}` : ` · esperando há ${duracao(v.chegada_em)}`
      }</div>
      <textarea rows="2" maxlength="500" placeholder="Observação sobre o estado (opcional)">${escapeHtml(obs)}</textarea>
      <div class="fila-acoes">
        ${
          lavando
            ? '<button type="button" class="btn primary" data-acao="concluir">Concluir lavagem</button>'
            : '<button type="button" class="btn primary" data-acao="iniciar">Iniciar lavagem</button>'
        }
        <button type="button" class="btn secondary" data-acao="fotos" ${v.qtd_fotos >= MAX_FOTOS ? "disabled" : ""}>📷 Fotos (${v.qtd_fotos}/${MAX_FOTOS})</button>
      </div>
      <div class="fila-acoes">
        <select data-acao="prioridade" aria-label="Preferencial">
          <option value="">Não preferencial</option>
          ${PREFERENCIAIS.map((p) => `<option value="${p}" ${v.preferencial === p ? "selected" : ""}>Preferencial: ${p}</option>`).join("")}
        </select>
        ${lavando ? '<button type="button" class="link-btn" data-acao="voltar">voltar para a fila</button>' : ""}
        <button type="button" class="link-btn danger" data-acao="cancelar">remover</button>
      </div>
    </div>`;
}

// Link do WhatsApp com a mensagem pronta para o motorista.
function linkAviso(c) {
  const texto = `Olá! A lavagem do veículo ${c.placa} foi concluída às ${hora(c.fim_em)}. Pode retirar no lavador.`;
  return `https://wa.me/${c.telefone.replace(/\D/g, "")}?text=${encodeURIComponent(texto)}`;
}

function botaoAviso(c, classe) {
  if (!c.telefone) return "";
  return `<a class="${classe}" data-avisar="${c.id}" target="_blank" rel="noopener" href="${escapeHtml(linkAviso(c))}">${
    c.avisado_em ? "avisar de novo" : "Avisar motorista no WhatsApp"
  }</a>`;
}

// Prontos hoje que têm telefone e ainda não foram avisados ficam no topo.
function renderAvisos(concluidas) {
  const pendentes = concluidas.filter((c) => c.telefone && !c.avisado_em && Date.now() - new Date(c.fim_em) < 12 * 3600000);
  document.getElementById("lav-avisar").innerHTML = pendentes
    .map(
      (c) => `
    <div class="fila-destaque pronto">
      <div><strong>${escapeHtml(c.placa)}</strong> pronto às ${hora(c.fim_em)}</div>
      ${botaoAviso(c, "btn primary")}
    </div>`
    )
    .join("");
}

function renderEstado(estado) {
  estadoAtual = estado;
  document.getElementById("lav-lavadores").innerHTML = estado.lavadores.map((n) => `<option value="${escapeHtml(n)}"></option>`).join("");

  const lavando = estado.abertos.filter((v) => v.status === "lavando");
  const fila = estado.abertos.filter((v) => v.status === "fila");
  document.getElementById("lav-andamento").innerHTML = lavando.length ? lavando.map((v) => cartao(v)).join("") : '<p class="muted">Nenhum veículo em lavagem.</p>';
  document.getElementById("lav-fila").innerHTML = fila.length ? fila.map((v, i) => cartao(v, i + 1)).join("") : '<p class="muted">Fila vazia.</p>';
  document.getElementById("lav-concluidas").innerHTML = estado.concluidas.length
    ? `<ul class="fila-lista">${estado.concluidas
        .map(
          (c) =>
            `<li><strong>${escapeHtml(c.placa)}</strong> <span class="muted">${hora(c.inicio_em)} até ${hora(c.fim_em)} (${duracao(c.inicio_em, c.fim_em)}) · ${escapeHtml(c.lavador)}${c.qtd_fotos ? ` · 📷 ${c.qtd_fotos}` : ""}${c.avisado_em ? ` · avisado ${hora(c.avisado_em)}` : ""}</span> ${botaoAviso(c, "link-btn")}</li>`
        )
        .join("")}</ul>`
    : '<p class="muted">Nenhuma lavagem concluída ainda.</p>';
  renderAvisos(estado.concluidas);

  // O toque abre o WhatsApp (o link segue normalmente) e marca como avisado.
  document.querySelectorAll("[data-avisar]").forEach((link) => {
    link.addEventListener("click", async () => {
      try {
        await acao(Number(link.dataset.avisar), "avisado");
      } catch (e) {
        console.warn("Não foi possível marcar como avisado:", e.message);
      }
      atualizar();
    });
  });

  document.querySelectorAll(".fila-cartao").forEach((el) => {
    const id = Number(el.dataset.id);
    const veiculo = estado.abertos.find((v) => v.id === id);
    const texto = el.querySelector("textarea");
    texto.addEventListener("input", () => (observacoes[id] = texto.value));

    el.querySelector('[data-acao="iniciar"]')?.addEventListener("click", () => {
      const lavador = nomeLavador();
      if (!lavador) {
        avisar("Escreva o seu nome em “Quem está lavando” antes de iniciar.", "error");
        document.getElementById("lav-nome").focus();
        return;
      }
      try {
        localStorage.setItem(LS_LAVADOR, lavador);
      } catch {}
      executar(async () => {
        await acao(id, "iniciar", { lavador });
        // Observação anotada antes de iniciar é salva junto.
        if (observacoes[id] != null) await acao(id, "fotos", { fotos: [], observacao: observacoes[id] });
      }, `Lavagem do ${veiculo.placa} iniciada.`);
    });
    el.querySelector('[data-acao="concluir"]')?.addEventListener("click", () => {
      if (!confirm(`Concluir a lavagem do ${veiculo.placa}?`)) return;
      executar(async () => {
        await acao(id, "concluir", { observacao: texto.value });
        delete observacoes[id];
      }, `Lavagem do ${veiculo.placa} concluída. ✔`);
    });
    el.querySelector('[data-acao="fotos"]').addEventListener("click", () => {
      veiculoDasFotos = veiculo;
      document.getElementById("lav-arquivos").click();
    });
    el.querySelector('[data-acao="prioridade"]').addEventListener("change", (e) => {
      executar(() => acao(id, "prioridade", { preferencial: e.target.value }), "Prioridade atualizada.");
    });
    el.querySelector('[data-acao="voltar"]')?.addEventListener("click", () => {
      if (!confirm(`Voltar o ${veiculo.placa} para a fila? O horário de início é apagado.`)) return;
      executar(() => acao(id, "voltar"), "Veículo voltou para a fila.");
    });
    el.querySelector('[data-acao="cancelar"]').addEventListener("click", () => {
      if (!confirm(`Remover o ${veiculo.placa}? Use quando o veículo desistiu ou foi lançado errado.`)) return;
      executar(() => acao(id, "cancelar"), "Veículo removido.");
    });
  });
}

// Um único seletor de arquivo, fora da área que é redesenhada: assim a foto
// não se perde se a tela atualizar enquanto a câmera está aberta.
document.getElementById("lav-arquivos").addEventListener("change", (e) => {
  const arquivos = [...e.target.files];
  e.target.value = "";
  const veiculo = veiculoDasFotos;
  if (!veiculo || !arquivos.length) return;
  const vagas = MAX_FOTOS - veiculo.qtd_fotos;
  executar(async () => {
    const lista = arquivos.slice(0, vagas);
    for (let i = 0; i < lista.length; i++) {
      avisar(`Enviando foto ${i + 1} de ${lista.length} do ${veiculo.placa}...`);
      const caminho = await enviarFoto(await reduzirFoto(lista[i]));
      await acao(veiculo.id, "fotos", { fotos: [caminho], observacao: observacoes[veiculo.id] ?? null });
    }
  }, `Fotos do ${veiculo.placa} salvas.`);
});

async function buscarEstado() {
  const { data, error } = await db.rpc("op_lavador_estado", { p_token: token });
  if (error) throw new Error(error.message);
  return data;
}

async function atualizar() {
  try {
    const estado = await buscarEstado();
    if (estado) renderEstado(estado);
  } catch (e) {
    console.warn("Não foi possível atualizar:", e.message);
  }
}

// Atualização automática, sem atrapalhar quem está digitando ou escolhendo.
function atualizarSeLivre() {
  const digitando = ["TEXTAREA", "INPUT", "SELECT"].includes(document.activeElement?.tagName);
  if (!document.hidden && !ocupado && !digitando) atualizar();
}

function montarPagina(setor) {
  document.title = `Lavador · ${setor}`;
  container.innerHTML = `
    <h2>${escapeHtml(setor)}</h2>
    <label>
      Quem está lavando
      <input type="text" id="lav-nome" list="lav-lavadores" maxlength="80" placeholder="Seu nome">
    </label>
    <datalist id="lav-lavadores"></datalist>
    <p id="lav-feedback" class="feedback"></p>
    <div id="lav-avisar"></div>
    <h3>Em lavagem</h3>
    <div id="lav-andamento"></div>
    <h3>Fila</h3>
    <div id="lav-fila"></div>
    <details class="lav-incluir">
      <summary>Incluir veículo que chegou sem ler o QR code</summary>
      <form id="form-incluir" class="form-card" style="padding:0; border:none;">
        ${camposVeiculo()}
        <button type="submit" class="btn primary">Colocar na fila</button>
      </form>
    </details>
    <h3>Últimas concluídas</h3>
    <div id="lav-concluidas"></div>
  `;
  try {
    document.getElementById("lav-nome").value = localStorage.getItem(LS_LAVADOR) || "";
  } catch {}
  document.getElementById("vei-placa").addEventListener("change", (e) => (e.target.value = normalizarPlaca(e.target.value)));
  document.getElementById("form-incluir").addEventListener("submit", (e) => {
    e.preventDefault();
    executar(async () => {
      await entrarNaFila(token);
      e.target.reset();
      e.target.closest("details").open = false;
    }, "Veículo colocado na fila.");
  });
}

(async function init() {
  if (!token) return renderErro("Link inválido: nenhum código informado.");
  try {
    const estado = await buscarEstado();
    if (!estado) return renderErro("Link inválido. Peça o link correto ao responsável.");
    montarPagina(estado.setor);
    renderEstado(estado);
    setInterval(atualizarSeLivre, INTERVALO_ATUALIZACAO_MS);
    document.addEventListener("visibilitychange", atualizarSeLivre);
  } catch (e) {
    renderErro("Erro ao carregar: " + e.message);
  }
})();
