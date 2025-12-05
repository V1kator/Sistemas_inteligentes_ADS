// --- Variáveis globais ---
let currentQRCode = null;
let videoStream = null;

// Scanner contínuo
let scanning = false;
let scanCanvas = null;
let scanCtx = null;
let lastScanned = null;
const scanCooldownMs = 3000; // tempo (ms) para não reprocessar o mesmo QR repetidamente

// Elementos DOM (assume que existam no HTML)
const video = document.getElementById("video");
const videoContainer = document.getElementById("videoContainer");
const scanButton = document.getElementById("scanButton");
const stopButton = document.getElementById("stopButton");

// ---------- GERAR QR CODE ----------
async function gerarQRCode() {
  const cepInput = document.getElementById("cep");
  const cep = cepInput.value.replace(/\D/g, "");
  const qrcodeDiv = document.getElementById("qrcode");
  const addressDiv = document.getElementById("address");
  const errorDiv = document.getElementById("errorMessage");
  const downloadBtn = document.getElementById("downloadBtn");

  // Limpa resultados anteriores
  qrcodeDiv.innerHTML = "";
  addressDiv.innerHTML = "";
  errorDiv.style.display = "none";
  downloadBtn.style.display = "none";

  // Validação do CEP
  if (cep.length !== 8) {
    errorDiv.textContent = "CEP inválido! Digite 8 números.";
    errorDiv.style.display = "block";
    return;
  }

  try {
    const res = await fetch(`https://viacep.com.br/ws/${cep}/json/`);
    if (!res.ok) throw new Error(`Erro na requisição ViaCEP (${res.status})`);
    const data = await res.json();
    if (data.erro) throw new Error("CEP não encontrado");

    // Exibe informações de endereço
    addressDiv.innerHTML = `
      <h3>Endereço:</h3>
      <p>${data.logradouro || "Não informado"}</p>
      <p>${data.bairro || "Não informado"}</p>
      <p>${data.localidade} - ${data.uf}</p>
    `;

    // Gera QR Code com o CEP (apenas números)
    // Limpar QR anterior com segurança
    qrcodeDiv.innerHTML = "";
    if (currentQRCode && typeof currentQRCode.clear === "function") {
      try { currentQRCode.clear(); } catch (_) { /* ignore */ }
    }

    // Algumas libs (qrcodejs) aceitam o construtor abaixo
    currentQRCode = new QRCode(qrcodeDiv, {
      text: data.cep ? data.cep.replace("-", "") : cep,
      width: 200,
      height: 200,
    });

    // Mostra botão de download
    downloadBtn.style.display = "block";
  } catch (err) {
    errorDiv.textContent = `Erro: ${err.message}`;
    errorDiv.style.display = "block";
  }
}

// ---------- DOWNLOAD DO QR ----------
// Faz fallback para <img> caso a lib gere <img> em vez de <canvas>
function downloadQRCode() {
  const qrcodeDiv = document.getElementById("qrcode");
  const canvas = qrcodeDiv.querySelector("canvas");
  const img = qrcodeDiv.querySelector("img");

  let dataUrl = null;

  if (canvas) {
    dataUrl = canvas.toDataURL("image/png");
  } else if (img) {
    // converte img -> canvas
    const temp = document.createElement("canvas");
    temp.width = img.naturalWidth || img.width;
    temp.height = img.naturalHeight || img.height;
    const ctx = temp.getContext("2d");
    ctx.drawImage(img, 0, 0, temp.width, temp.height);
    dataUrl = temp.toDataURL("image/png");
  } else {
    console.warn("Nenhum QR encontrado para download.");
    return;
  }

  const link = document.createElement("a");
  const cep = document.getElementById("cep").value.replace(/\D/g, "") || "unknown";
  link.download = `qrcode-cep-${cep}.png`;
  link.href = dataUrl;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

// ---------- FORMATAÇÃO AUTOMÁTICA DO CEP ----------
document.getElementById("cep").addEventListener("input", function (e) {
  let value = e.target.value.replace(/\D/g, "");
  if (value.length > 5) {
    value = value.substring(0, 5) + "-" + value.substring(5, 8);
  }
  e.target.value = value;
});

// ---------- SCANNER CONTÍNUO (start/stop/tick) ----------
function startScan() {
  if (scanning) return;

  // Limpar UI e mostrar elementos
  document.getElementById("qrcode").innerHTML = "";
  document.getElementById("address").innerHTML = "";
  document.getElementById("errorMessage").style.display = "none";
  document.getElementById("downloadBtn").style.display = "none";

  videoContainer.style.display = "block";
  stopButton.style.display = "inline-block";
  scanButton.style.display = "none";

  scanning = true;

  // cria canvas offscreen apenas uma vez
  if (!scanCanvas) {
    scanCanvas = document.createElement("canvas");
    scanCtx = scanCanvas.getContext("2d");
  }

  navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } })
    .then(function (stream) {
      videoStream = stream;
      video.srcObject = stream;
      // tenta play (alguns navegadores exigem interação do usuário)
      video.play().catch(() => { });
      // inicia o loop
      requestAnimationFrame(tick);
    })
    .catch(function (err) {
      alert("Erro ao acessar a câmera: " + err);
      stopScan();
    });
}

function stopScan() {
  if (!scanning) return;

  scanning = false;

  if (videoStream) {
    videoStream.getTracks().forEach((track) => track.stop());
    videoStream = null;
  }

  try {
    video.pause();
    video.srcObject = null;
  } catch (_) { }

  videoContainer.style.display = "none";
  stopButton.style.display = "none";
  scanButton.style.display = "inline-block";
  // reset last scanned para próxima vez
  lastScanned = null;
}

function tick() {
  if (!scanning) return;

  if (video.readyState === video.HAVE_ENOUGH_DATA && video.videoWidth > 0 && video.videoHeight > 0) {
    // Ajusta canvas conforme video
    scanCanvas.width = video.videoWidth;
    scanCanvas.height = video.videoHeight;

    // Desenha frame atual
    scanCtx.drawImage(video, 0, 0, scanCanvas.width, scanCanvas.height);

    try {
      const imageData = scanCtx.getImageData(0, 0, scanCanvas.width, scanCanvas.height);
      const code = jsQR(imageData.data, imageData.width, imageData.height, {
        inversionAttempts: "dontInvert",
      });

      if (code && code.data) {
        const data = code.data.toString();

        // evita reprocessar o mesmo QR muitas vezes por segundo
        if (lastScanned !== data) {
          lastScanned = data;
          // Processa sem parar a câmera: permite múltiplos QRs
          buscarEndereco(data);

          // Reseta lastScanned após cooldown permitindo leitura novamente
          setTimeout(() => {
            lastScanned = null;
          }, scanCooldownMs);
        }
      }
    } catch (err) {
      // getImageData pode lançar em contextos restritos — logamos e seguimos
      console.warn("Erro ao processar frame:", err);
    }
  }

  // Continua o loop enquanto scanning for true
  requestAnimationFrame(tick);
}

// ---------- BUSCAR ENDEREÇO (ViaCEP + lógica de rotas) ----------
async function buscarEndereco(cep) {
  const cepNumerico = cep.replace(/\D/g, "");
  const addressDiv = document.getElementById("address");
  const errorDiv = document.getElementById("errorMessage");

  // Limpa resultados anteriores
  // note: aqui optamos por manter histórico visual; se preferir limpar, descomente:
  // addressDiv.innerHTML = "";

  errorDiv.style.display = "none";

  // Validação do CEP
  if (cepNumerico.length !== 8) {
    errorDiv.textContent = "CEP inválido no QR Code!";
    errorDiv.style.display = "block";
    return;
  }

  try {
    const res = await fetch(`https://viacep.com.br/ws/${cepNumerico}/json/`);
    if (!res.ok) throw new Error(`Erro ViaCEP (${res.status})`);
    const data = await res.json();
    if (data.erro) throw new Error("CEP não encontrado");

    const uf = data.uf;

    // Define regiões
    const norteNordeste = [
      "AC", "AM", "AP", "PA", "RO", "RR", "TO", "AL", "BA", "CE", "MA", "PB", "PE", "PI", "RN", "SE"
    ];
    const sulSudeste = ["SP", "RJ", "MG", "ES", "PR", "SC", "RS"];
    const centroOeste = ["DF", "GO", "MT", "MS"];

    // Decide qual rota chamar (com try/catch para evitar exceptions)
    try {
      if (norteNordeste.includes(uf)) {
        // exemplo: chamada http para um backend local
        await fetch("http://localhost:3000/esquerda").then(r => r.text()).then(txt => console.log(txt)).catch(e => console.error(e));
      } else if (sulSudeste.includes(uf)) {
        await fetch("http://localhost:3000/direita").then(r => r.text()).then(txt => console.log(txt)).catch(e => console.error(e));
      } else if (centroOeste.includes(uf)) {
        console.log("Centro-Oeste: nenhum comando enviado.");
      } else {
        console.log("UF não mapeada:", uf);
      }
    } catch (err) {
      console.error("Erro ao chamar rota local:", err);
    }

    // Exibe informações de endereço (estrutura visual mantida)
    addressDiv.innerHTML = `
      <div class="address-wrapper">
        <div class="address-card">
          <div class="address-left">
            <div class="address-info">
              <h3>Dados - Encomenda</h3>
              <p>Logradouro: ${data.logradouro || 'Não informado'}</p>
              <p>Complemento: ${data.complemento || 'Não informado'}</p>
              <p>Bairro: ${data.bairro || 'Não informado'}</p>
              <p>${data.localidade} - ${data.uf}</p>
              <p>CEP: ${data.cep}</p>
            </div>
          </div>
          <div class="address-right">
            <h4>Ponto Detectado!</h4>
            <img src="./icons/caminhao.gif" alt="Gif entrega" class="gif">
          </div>
        </div>

        <div class="delivery-status-card">
          <h3 class="delivery-title">Em trânsito</h3>
          <p class="delivery-subtitle">Encomenda à caminho.</p>

          <div class="delivery-progress">
            <div class="step active"><span class="icon"><img src="./icons/box.svg" class="icons"></span></div>
            <div class="step"><span class="icon"><img src="./icons/truck.svg" class="icons"></span></div>
            <div class="step"><span class="icon"><img src="./icons/home.svg" class="icons"></span></div>
          </div>

          <p class="delivery-time-label">Entrega estimada</p>
          <p class="delivery-time">4 de dezembro</p>
        </div>
      </div>
    `;
  } catch (error) {
    errorDiv.textContent = `Erro: ${error.message}`;
    errorDiv.style.display = "block";
  }
}

// ---------- ENVIAR PARA ARDUINO (Web Serial) ----------
async function enviarParaArduino(ponto_de_entrega) {
  if (!("serial" in navigator)) {
    console.error("Web Serial API não disponível neste navegador.");
    alert("Seu navegador não suporta Web Serial API. Use Chromium/Edge com suporte a Web Serial.");
    return;
  }

  try {
    const port = await navigator.serial.requestPort();
    await port.open({ baudRate: 9600 });

    const encoder = new TextEncoderStream();
    const outputDone = encoder.readable.pipeTo(port.writable);
    const writer = encoder.writable.getWriter();

    await writer.write(ponto_de_entrega.toString() + "\n");

    writer.releaseLock();
    await outputDone;
    // opcional: fechar porta (port.close()) se não for mais usar
    // await port.close();
  } catch (err) {
    console.error("Erro ao enviar para Arduino:", err);
  }
}
