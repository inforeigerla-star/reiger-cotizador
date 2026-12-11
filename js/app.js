/*
  app.js
  ------------------------------------------------------------------
  Wiring de la interfaz: PIN, carga de Excel, formulario, ítems,
  totales en vivo, generación de PDF e historial.
*/

(function () {
  const CFG = window.REIGER_CONFIG;

  // ---------------- Estado ----------------
  let excelData = null;         // resultado de ReigerXlsx.cargarArchivo
  let items = [];               // [{codigo, descripcion, cantidad}]
  let tablaDescuentos = cargarTablaDescuentos();
  let cuentaAbiertaNumero = null; // N° de cotización cuyo estado de cuenta está abierto en el modal
  let edicionRevisionDe = null;   // N° de la cotización que se está "editando" (se genera una revisión nueva, no se pisa la original)

  // ---------------- Utilidades ----------------
  const $ = (id) => document.getElementById(id);

  function cargarTablaDescuentos() {
    try {
      const raw = localStorage.getItem("reiger_tabla_descuentos_v1");
      // Se mezcla sobre los valores de config.js: así, si se agregan cantidades
      // nuevas (ej. 11 a 20), aparecen aunque ya hubiera una tabla guardada en
      // este navegador, y lo que el usuario editó antes se respeta.
      if (raw) return Object.assign({}, CFG.tablaDescuentos, JSON.parse(raw));
    } catch (e) { /* noop */ }
    return Object.assign({}, CFG.tablaDescuentos);
  }
  function guardarTablaDescuentos() {
    localStorage.setItem("reiger_tabla_descuentos_v1", JSON.stringify(tablaDescuentos));
  }

  function maxItemsActual() {
    return $("fModalidad").value === "Sudamérica c/desc." ? CFG.maxItems.conDescuento : CFG.maxItems.normal;
  }

  // El campo País muestra la lista completa para las modalidades
  // "Argentina" / "Argentina c/desc.", y solo países sudamericanos +
  // Miami para "Sudamérica" / "Sudamérica c/desc.". Si el País ya
  // elegido no existe en la lista nueva, se cae al primero de la lista.
  function renderOpcionesPais() {
    const fPais = $("fPais");
    const anterior = fPais.value;
    const modalidad = $("fModalidad").value;
    const esSudamerica = modalidad === "Sudamérica" || modalidad === "Sudamérica c/desc.";
    const lista = esSudamerica ? CFG.paisesSudamerica : CFG.paises;

    fPais.innerHTML = "";
    lista.forEach(p => {
      const op = document.createElement("option");
      op.value = p; op.textContent = p;
      fPais.appendChild(op);
    });
    fPais.value = lista.includes(anterior) ? anterior : lista[0];
  }

  // ---------------- Cache del Excel cargado ----------------
  // Guarda los datos YA PARSEADOS (no el archivo original) en este
  // navegador, para no tener que volver a seleccionar el Excel cada
  // vez que se abre la app. Se pisa solo cuando el usuario carga un
  // archivo nuevo.
  const EXCEL_CACHE_KEY = "reiger_excel_cache_v1";

  function guardarExcelCache(data, nombreArchivo) {
    try {
      localStorage.setItem(EXCEL_CACHE_KEY, JSON.stringify({
        data, nombreArchivo, fecha: new Date().toISOString()
      }));
    } catch (e) {
      console.warn("No pude guardar el Excel en caché (puede ser muy grande para este navegador).", e);
    }
  }

  function leerExcelCache() {
    try {
      const raw = localStorage.getItem(EXCEL_CACHE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  // ==========================================================
  // PIN
  // ==========================================================
  function initPin() {
    const yaEntro = sessionStorage.getItem("reiger_pin_ok") === "1";
    if (yaEntro) return mostrarApp();

    $("pinBoton").addEventListener("click", intentarPin);
    $("pinInput").addEventListener("keydown", (e) => { if (e.key === "Enter") intentarPin(); });
    $("pinInput").focus();
  }

  function intentarPin() {
    const valor = $("pinInput").value.trim();
    if (valor === CFG.pin) {
      sessionStorage.setItem("reiger_pin_ok", "1");
      mostrarApp();
    } else {
      $("pinError").textContent = "PIN incorrecto.";
      $("pinInput").value = "";
      $("pinInput").focus();
    }
  }

  function mostrarApp() {
    $("pantallaPin").classList.add("oculto");
    $("app").classList.remove("oculto");
    initApp();
    // OJO: "const" de nivel superior no cuelga de window, por eso typeof y no window.X
    if (typeof ReigerRepuestos !== "undefined") ReigerRepuestos.init();

    // Secciones plegables (título clickeable). El estado queda recordado en este navegador.
    document.querySelectorAll("section.panel[data-plegable]").forEach(sec => {
      const h2 = sec.querySelector("h2");
      if (!h2) return;
      const clave = "reiger_plegado_" + sec.id;
      sec.classList.toggle("plegado", localStorage.getItem(clave) === "1");
      h2.title = "Tocá para mostrar u ocultar";
      h2.addEventListener("click", () => {
        sec.classList.toggle("plegado");
        localStorage.setItem(clave, sec.classList.contains("plegado") ? "1" : "0");
      });
    });

    // Presupuestos confirmados: se puede plegar tocando el título (queda recordado en este navegador).
    const tituloConf = $("tituloConfirmados"), listaConf = $("listaConfirmados");
    const aplicarPlegado = (plegado) => {
      listaConf.classList.toggle("oculto", plegado);
      tituloConf.classList.toggle("plegado", plegado);
    };
    aplicarPlegado(localStorage.getItem("reiger_confirmados_plegado") === "1");
    tituloConf.addEventListener("click", () => {
      const plegado = !listaConf.classList.contains("oculto");
      aplicarPlegado(plegado);
      localStorage.setItem("reiger_confirmados_plegado", plegado ? "1" : "0");
    });

    // Sincronización con Firebase: cuando llegan datos de otro dispositivo
    // se vuelve a dibujar lo que esté a la vista.
    window.addEventListener("reiger-sync", () => {
      renderConfirmados();
      if (!$("modalHistorial").classList.contains("oculto")) renderHistorial();
      if (!$("modalCuenta").classList.contains("oculto") && cuentaAbiertaNumero != null) renderCuenta();
      $("fNConsulta").value = ReigerHistorial.siguienteNumero();
    });
    if (typeof ReigerSync !== "undefined") ReigerSync.init();
  }

  // ==========================================================
  // T.C. (dólar oficial) automático, vía DolarAPI (gratis, sin key).
  // Se trae solo al abrir la app y con el botón ⟳; si falla (sin
  // conexión, etc.) se deja el valor que ya estuviera cargado.
  // ==========================================================
  async function actualizarDolarOficial() {
    const estado = $("dolarEstado");
    if (estado) estado.textContent = "Actualizando…";
    try {
      const resp = await fetch("https://dolarapi.com/v1/dolares/oficial");
      if (!resp.ok) throw new Error("HTTP " + resp.status);
      const data = await resp.json();
      if (typeof data.venta !== "number") throw new Error("Respuesta inesperada");
      $("fDolarVenta").value = data.venta;
      recalcularTodo();
      const hora = new Date(data.fechaActualizacion || Date.now())
        .toLocaleString("es-AR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
      if (estado) estado.textContent = `Oficial (DolarAPI) — actualizado ${hora}`;
    } catch (err) {
      if (estado) estado.textContent = "No se pudo actualizar automáticamente. Podés cargarlo a mano.";
      console.warn("No se pudo traer el dólar oficial:", err);
    }
  }

  // ==========================================================
  // Inicialización de la app
  // ==========================================================
  function initApp() {
    $("contactoHeader").textContent = `${CFG.contacto.email}  ·  ${CFG.contacto.telefono}`;

    // País (la lista depende de la modalidad, ver renderOpcionesPais)
    renderOpcionesPais();

    // Defaults
    $("fFecha").valueAsDate = new Date();
    $("fValidez").value = CFG.defaults.validez;
    $("fIncoterm").value = CFG.defaults.incoterm;
    $("fCondPago").value = CFG.defaults.condPago;
    $("fEnvioUnitario").value = CFG.defaults.envioUnitarioUSD;
    $("fMoneda").value = CFG.defaults.monedaSalida;
    $("fBasePago").value = CFG.defaults.baseParaPlanDePago;
    $("fPorcInicio").value = 50;
    $("fNConsulta").value = ReigerHistorial.siguienteNumero();

    renderTablaDescuentos();
    actualizarVisibilidadDescuentos();
    actualizarVisibilidadIva();
    renderItems();
    if (typeof ReigerRentab !== "undefined") ReigerRentab.init(contextoRentabilidad);
    recalcularTodo();
    renderConfirmados();

    // Restaurar el Excel de la última vez, si hay uno guardado en este navegador
    const cache = leerExcelCache();
    if (cache && cache.data) {
      aplicarExcelData(cache.data, cache.nombreArchivo, cache.fecha);
    }

    // Dólar oficial en vivo (pisa el valor del Excel si la consulta funciona)
    actualizarDolarOficial();
    $("btnActualizarDolar").addEventListener("click", actualizarDolarOficial);

    // Listeners
    $("inputExcel").addEventListener("change", onArchivoSeleccionado);
    $("fSet").addEventListener("input", onSetSeleccionado);
    $("fModalidad").addEventListener("change", () => {
      renderOpcionesPais();
      actualizarVisibilidadDescuentos();
      actualizarVisibilidadIva();
      limitarItemsAlMaximo();
      recalcularTodo();
    });
    ["fCantidadSets", "fEnvioUnitario", "fIncluirEnvio", "fMoneda", "fDolarVenta", "fAplicaIva", "fBasePago", "fPorcInicio", "fCliente"]
      .forEach(id => $(id).addEventListener("input", recalcularTodo));

    // Comparador de modalidades (Escenario B): reutiliza el mismo cliente,
    // ítems y set ya cargados en el panel principal; solo cambian modalidad,
    // cantidad de sets y envío, que es lo que se quiere comparar.
    $("fComparar").addEventListener("change", () => {
      const activo = $("fComparar").checked;
      $("bloqueComparacion").classList.toggle("oculto", !activo);
      if (activo) {
        $("fCantidadSetsB").value = $("fCantidadSets").value;
        $("fEnvioUnitarioB").value = $("fEnvioUnitario").value;
        $("fIncluirEnvioB").value = $("fIncluirEnvio").value;
        $("fModalidadB").value = $("fModalidad").value === "Argentina" ? "Sudamérica" : "Argentina";
      }
      actualizarVisibilidadDescuentos();
      actualizarVisibilidadIva();
      recalcularTodo();
    });
    ["fModalidadB", "fCantidadSetsB", "fEnvioUnitarioB", "fIncluirEnvioB", "fAplicaIvaB"].forEach(id =>
      $(id).addEventListener("input", () => {
        actualizarVisibilidadDescuentos();
        actualizarVisibilidadIva();
        recalcularTodo();
      })
    );

    $("btnAgregarItem").addEventListener("click", () => {
      if (items.length >= maxItemsActual()) return;
      items.push({ codigo: "", descripcion: "", cantidad: 1 });
      renderItems();
    });

    $("btnGenerarPdf").addEventListener("click", generarPdf);

    $("btnVerHistorial").addEventListener("click", () => {
      renderHistorial();
      $("modalHistorial").classList.remove("oculto");
    });
    $("btnCerrarHistorial").addEventListener("click", () => $("modalHistorial").classList.add("oculto"));
    $("btnCancelarEdicion").addEventListener("click", () => {
      edicionRevisionDe = null;
      actualizarAvisoEdicion();
    });
    $("btnCerrarCuenta").addEventListener("click", () => $("modalCuenta").classList.add("oculto"));
    $("btnAgregarPago").addEventListener("click", () => {
      const monto = Number($("fPagoMonto").value) || 0;
      if (monto <= 0) { alert("Ingresá un monto de pago mayor a 0."); return; }
      if (!$("fPagoFecha").value) { alert("Elegí la fecha del pago."); return; }
      ReigerCuentas.agregarPago(cuentaAbiertaNumero, {
        fecha: $("fPagoFecha").value,
        monto,
        medio: $("fPagoMedio").value,
        nota: $("fPagoNota").value.trim()
      });
      $("fPagoMonto").value = "";
      $("fPagoNota").value = "";
      renderCuenta();
      renderConfirmados();
    });
    $("btnExportarCuentaPdf").addEventListener("click", () => {
      const cuenta = ReigerCuentas.obtener(cuentaAbiertaNumero);
      if (!cuenta) return;
      const { totalPagado, saldoPendiente } = ReigerCuentas.calcularSaldo(cuenta);
      const doc = ReigerPdf.generarEstadoCuenta({
        cuenta, totalPagado, saldoPendiente,
        contacto: CFG.contacto,
        banco: CFG.banco
      });
      doc.save(ReigerPdf.nombreArchivoCuenta(cuenta.numero, cuenta.cliente));
    });
    $("btnExportarHistorial").addEventListener("click", () => ReigerHistorial.exportarXlsx());
    $("btnImportarHistorialBtn").addEventListener("click", () => $("inputImportarHistorial").click());
    $("btnVaciarHistorial").addEventListener("click", () => {
      if (!confirm("¿Vaciar todo el historial de cotizaciones? Esta acción no se puede deshacer (los PDF ya descargados no se ven afectados).")) return;
      ReigerHistorial.vaciarTodo();
      renderHistorial();
    });
    $("inputImportarHistorial").addEventListener("change", async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      try {
        const n = await ReigerHistorial.importarXlsx(file);
        alert(`Historial actualizado: ${n} cotizaciones en total.`);
        renderHistorial();
        $("fNConsulta").value = ReigerHistorial.siguienteNumero();
      } catch (err) {
        alert("No pude importar el archivo: " + err.message);
      }
      e.target.value = "";
    });
  }

  // ==========================================================
  // Carga del Excel
  // ==========================================================
  async function onArchivoSeleccionado(e) {
    const file = e.target.files[0];
    if (!file) return;
    const estado = $("estadoArchivo");
    estado.className = "estado-archivo";
    estado.innerHTML = "Leyendo archivo…";

    try {
      const data = await ReigerXlsx.cargarArchivo(file);
      guardarExcelCache(data, file.name);
      aplicarExcelData(data, file.name, new Date().toISOString());
    } catch (err) {
      estado.className = "estado-archivo error";
      estado.innerHTML = "Error al leer el archivo: " + err.message +
        ` <input type="file" id="inputExcel" accept=".xlsx,.xlsm,.xls" title="Probar con otro archivo">`;
      const nuevoInput = estado.querySelector("#inputExcel");
      if (nuevoInput) nuevoInput.addEventListener("change", onArchivoSeleccionado);
      excelData = null;
    }
  }

  // Aplica datos ya parseados (recién cargados o restaurados de caché)
  // a la interfaz: combo de sets, datalist de códigos, T.C. e IVA.
  function aplicarExcelData(data, nombreArchivo, fechaIso) {
    excelData = data;
    const estado = $("estadoArchivo");
    const fecha = fechaIso ? new Date(fechaIso).toLocaleString("es-AR") : "";
    estado.className = "estado-archivo ok";
    estado.innerHTML = `<div class="estado-texto"><div class="estado-titulo">Cargado: <strong>${nombreArchivo || "archivo"}</strong></div>` +
      `<div class="estado-detalle">${data.setOrder.length} sets · ${data.codigosList.length} códigos` + (fecha ? ` · guardado el ${fecha}` : "") + `</div></div>` +
      `<label class="estado-cambiar">Cargar otro archivo <input type="file" id="inputExcel" accept=".xlsx,.xlsm,.xls" title="Cargar otro archivo"></label>`;
    // El input de arriba reemplaza al que había; hay que re-engancharlo.
    const nuevoInput = estado.querySelector("#inputExcel");
    if (nuevoInput) nuevoInput.addEventListener("change", onArchivoSeleccionado);

    const fSet = $("fSet");
    const setElegido = fSet.value;
    const datalistSets = $("datalistSets");
    datalistSets.innerHTML = "";
    data.setOrder.forEach(nombre => {
      const op = document.createElement("option");
      op.value = nombre;
      datalistSets.appendChild(op);
    });
    fSet.value = (setElegido && data.setOrder.includes(setElegido)) ? setElegido : "";

    const datalist = $("datalistCodigos");
    datalist.innerHTML = "";
    data.codigosList.forEach(cod => {
      const op = document.createElement("option");
      op.value = cod; op.label = data.codigos[cod] || "";
      datalist.appendChild(op);
    });

    if (data.dolarVenta) $("fDolarVenta").value = data.dolarVenta;
    if (typeof data.ivaPct === "number") CFG.defaults.ivaPct = data.ivaPct;

    recalcularTodo();
  }

  function onSetSeleccionado() {
    const nombreSet = $("fSet").value;
    if (!excelData || !nombreSet) { recalcularTodo(); return; }
    // El campo ahora es de texto libre con autocompletado (datalist): mientras
    // el usuario todavía está escribiendo o filtrando, el valor no coincide
    // con ningún set real todavía — no tocamos los ítems hasta que elija uno
    // exacto, para no ir vaciando la tabla en cada letra que tipea.
    if (!excelData.setOrder.includes(nombreSet)) { recalcularTodo(); return; }

    const componentes = excelData.componentesPorSet[nombreSet] || [];
    const max = maxItemsActual();
    // La descripción visible sigue la misma prioridad que el Excel original:
    // primero BASE DE DATOS (VLOOKUP por código); Info!B solo como respaldo
    // si el código no está cargado en BASE DE DATOS.
    items = componentes.slice(0, max).map(c => ({
      codigo: c.codigo,
      descripcion: excelData.codigos[c.codigo] || c.descripcion || "",
      cantidad: 1
    }));
    renderItems();
    recalcularTodo();
  }

  // ==========================================================
  // Ítems
  // ==========================================================
  function limitarItemsAlMaximo() {
    const max = maxItemsActual();
    if (items.length > max) {
      items = items.slice(0, max);
      renderItems();
    } else {
      renderItems();
    }
  }

  function renderItems() {
    const tbody = $("tbodyItems");
    tbody.innerHTML = "";
    items.forEach((item, idx) => {
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td style="text-align:center; color:#999;">${idx + 1}</td>
        <td class="col-codigo">
          <input type="text" list="datalistCodigos" value="${escapeAttr(item.codigo)}" data-idx="${idx}" data-campo="codigo">
        </td>
        <td>
          <input type="text" value="${escapeAttr(item.descripcion)}" data-idx="${idx}" data-campo="descripcion">
        </td>
        <td class="col-cant">
          <input type="number" min="1" max="999" value="${item.cantidad}" data-idx="${idx}" data-campo="cantidad">
        </td>
        <td><button type="button" class="quitar" data-idx="${idx}" title="Quitar ítem">✕</button></td>
      `;
      tbody.appendChild(tr);
    });

    tbody.querySelectorAll("input").forEach(inp => {
      inp.addEventListener("input", onItemInputChange);
    });
    tbody.querySelectorAll("button.quitar").forEach(btn => {
      btn.addEventListener("click", () => {
        items.splice(Number(btn.dataset.idx), 1);
        renderItems();
      });
    });

    $("itemsContador").textContent = `${items.length} / ${maxItemsActual()} ítems`;
    $("btnAgregarItem").disabled = items.length >= maxItemsActual();
  }

  function onItemInputChange(e) {
    const idx = Number(e.target.dataset.idx);
    const campo = e.target.dataset.campo;
    if (!items[idx]) return;
    if (campo === "codigo") {
      items[idx].codigo = e.target.value;
      if (excelData && excelData.codigos[e.target.value]) {
        items[idx].descripcion = excelData.codigos[e.target.value];
        renderItems();
        return;
      }
    } else if (campo === "cantidad") {
      items[idx].cantidad = Math.max(1, Number(e.target.value) || 1);
    } else {
      items[idx].descripcion = e.target.value;
    }
  }

  function escapeAttr(s) {
    return String(s || "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
  }

  // ==========================================================
  // Tabla de descuentos
  // ==========================================================
  function renderTablaDescuentos() {
    const tabla = $("tablaDescuentos");
    const cantidades = Object.keys(tablaDescuentos).map(Number).sort((a, b) => a - b);
    // En bloques de 5 columnas (cantidad arriba, % abajo) para que, aunque haya
    // hasta 20 cantidades, la tabla entre siempre en el ancho del panel.
    const POR_FILA = 5;
    let html = "";
    for (let i = 0; i < cantidades.length; i += POR_FILA) {
      const bloque = cantidades.slice(i, i + POR_FILA);
      const relleno = "<td></td>".repeat(POR_FILA - bloque.length);
      html += "<tr><th>Sets</th>" + bloque.map(c => `<td>${c}</td>`).join("") + relleno + "</tr>";
      html += "<tr><th>Desc. %</th>" + bloque.map(c =>
        `<td><input type="number" step="1" min="0" max="100" value="${Math.round(tablaDescuentos[c] * 100)}" data-cant="${c}"></td>`
      ).join("") + relleno + "</tr>";
    }
    tabla.innerHTML = html;
    // Resumen para mirar sin abrir la tabla: primera, una intermedia y última cantidad.
    const resumen = $("resumenDescuentos");
    if (resumen && cantidades.length) {
      const pc = (c) => `${c}→${Math.round(tablaDescuentos[c] * 100)}%`;
      const medio = cantidades[Math.floor(cantidades.length / 2)];
      resumen.textContent = " · " + [cantidades[0], medio, cantidades[cantidades.length - 1]].map(pc).join("  ");
    }
    tabla.querySelectorAll("input").forEach(inp => {
      inp.addEventListener("input", () => {
        const cant = Number(inp.dataset.cant);
        tablaDescuentos[cant] = (Number(inp.value) || 0) / 100;
        guardarTablaDescuentos();
        recalcularTodo();
      });
    });
  }

  function actualizarVisibilidadDescuentos() {
    const esConDesc = ReigerCalc.tieneDescuentoPorCantidad($("fModalidad").value) ||
      ($("fComparar").checked && ReigerCalc.tieneDescuentoPorCantidad($("fModalidadB").value));
    $("bloqueTablaDescuentos").classList.toggle("oculto", !esConDesc);
  }

  // El campo "IVA" (con/sin) solo tiene sentido en las modalidades
  // Argentina (en las de exterior nunca se cobra IVA, así que no hay nada
  // para elegir ahí).
  function actualizarVisibilidadIva() {
    $("campoAplicaIva").classList.toggle("oculto", !ReigerCalc.esVentaArgentina($("fModalidad").value));
    $("campoAplicaIvaB").classList.toggle("oculto", !ReigerCalc.esVentaArgentina($("fModalidadB").value));
  }

  // ==========================================================
  // Cálculo y totales en vivo
  // ==========================================================
  // El sufijo permite reutilizar esta misma función para el escenario
  // principal (sin sufijo) y para el escenario de comparación ("B"): los
  // dos comparten cliente, ítems, set, moneda y T.C. — solo cambian
  // modalidad, cantidad de sets y envío, que es justamente lo que se
  // quiere poder comparar.
  function obtenerInputCalculo(sufijo) {
    sufijo = sufijo || "";
    const modalidad = $("fModalidad" + sufijo).value;
    const nombreSet = $("fSet").value;
    const precioUnitarioUSD = excelData && nombreSet
      ? ReigerCalc.precioUnitarioSet(excelData.sets, nombreSet, modalidad)
      : null;

    if (!sufijo) {
      $("fPrecioUnitario").value = precioUnitarioUSD !== null ? precioUnitarioUSD.toFixed(2) : "—";
    }

    return {
      modalidad,
      cantidadSets: Number($("fCantidadSets" + sufijo).value) || 0,
      precioUnitarioUSD,
      tablaDescuentos,
      envioUnitarioUSD: Number($("fEnvioUnitario" + sufijo).value) || 0,
      incluirEnvio: $("fIncluirEnvio" + sufijo).value === "Sí",
      monedaSalida: $("fMoneda").value,
      dolarVenta: Number($("fDolarVenta").value) || 0,
      ivaPct: (excelData && typeof excelData.ivaPct === "number") ? excelData.ivaPct : CFG.defaults.ivaPct,
      aplicaIva: $("fAplicaIva" + sufijo).value !== "no",
      baseParaPlanDePago: $("fBasePago").value,
      porcentajeInicio: $("fPorcInicio").value
    };
  }

  function recalcularTotales(sufijo) {
    sufijo = sufijo || "";
    const input = obtenerInputCalculo(sufijo);
    const c = ReigerCalc.calcular(input);
    const moneda = input.monedaSalida;

    let html = "";
    if (ReigerCalc.tieneDescuentoPorCantidad(input.modalidad) && c.precioValido) {
      html += fila("Precio unitario (sin descuento)", ReigerCalc.formatoMoneda(c.precioUnitarioConvertido, moneda));
      html += fila(`Precio unitario (con descuento ${Math.round(c.descuentoAplicado * 100)}%)`, ReigerCalc.formatoMoneda(c.precioUnitarioConDescuento, moneda));
    }
    // Si es Argentina sin IVA, no hay desglose que mostrar (ver calc.js):
    // etiquetaPrimeraLinea/etiquetaSegundaLinea vienen null y se saltean.
    if (c.etiquetaPrimeraLinea) {
      html += fila(c.etiquetaPrimeraLinea, ReigerCalc.formatoMoneda(c.totalSetsConvertido, moneda));
    }
    if (c.etiquetaSegundaLinea) {
      html += fila(c.etiquetaSegundaLinea, ReigerCalc.formatoMoneda(c.segundaLineaConvertida, moneda));
    }
    html += `<div class="fila final"><span>${c.etiquetaTotalFinal}</span><span>${ReigerCalc.formatoMoneda(c.totalFinal, moneda)}</span></div>`;
    html += `<div class="fila pago"><span>${c.pctInicio}% inicio producción</span><span>${ReigerCalc.formatoMoneda(c.pagoInicio, moneda)}</span></div>`;
    html += `<div class="fila pago"><span>${c.pctFinal}% al finalizar</span><span>${ReigerCalc.formatoMoneda(c.pagoFinal, moneda)}</span></div>`;
    if (!c.precioValido) {
      html += `<div class="aviso" style="margin-top:.6rem;">Elegí un archivo Excel y un set para calcular el precio.</div>`;
    }
    $("bloqueTotales" + sufijo).innerHTML = html;

    if (!sufijo) {
      const faltan = [];
    if (!$("fCliente").value.trim()) faltan.push("el nombre del cliente");
    if (!c.precioValido) faltan.push("un set (y el Excel cargado)");
    $("btnGenerarPdf").disabled = faltan.length > 0;
    $("motivoPdf").textContent = faltan.length ? "Para generar el PDF falta: " + faltan.join(" y ") + "." : "";
    }
  }
  function fila(label, valor) {
    return `<div class="fila"><span>${label}</span><span>${valor}</span></div>`;
  }

  // Recalcula el escenario principal y, si el comparador de modalidades
  // está activo, también el escenario B — así no hay que acordarse de
  // llamarlo dos veces en cada listener.
  function recalcularTodo() {
    recalcularTotales();
    if ($("fComparar").checked) recalcularTotales("B");
    if (typeof ReigerRentab !== "undefined") ReigerRentab.refrescar();
  }

  // Datos que necesita el panel de rentabilidad (solo lectura, uso interno).
  function contextoRentabilidad() {
    const modalidad = $("fModalidad").value;
    const nombreSet = $("fSet").value;
    const set = excelData && nombreSet ? excelData.sets[nombreSet] : null;
    const cantidad = Number($("fCantidadSets").value) || 0;
    const descCliente = ReigerCalc.tieneDescuentoPorCantidad(modalidad)
      ? ReigerCalc.descuentoPorCantidad(tablaDescuentos, cantidad) : 0;
    return {
      set, costeo: excelData ? excelData.costeo : null, modalidad, cantidad, descCliente,
      precioLista: set ? ReigerCalc.precioUnitarioSet(excelData.sets, nombreSet, modalidad) : null
    };
  }

  // ==========================================================
  // Generar PDF
  // ==========================================================
  function generarPdf() {
    const cliente = $("fCliente").value.trim();
    const nombreSet = $("fSet").value;
    if (!cliente) { alert("Falta el nombre del cliente."); return; }
    if (!nombreSet) { alert("Elegí un set."); return; }
    if (!excelData) { alert("Primero cargá el archivo Excel con precios."); return; }

    const input = obtenerInputCalculo();
    const calculo = ReigerCalc.calcular(input);
    if (!calculo.precioValido) { alert("No encontré precio para ese set en la modalidad elegida."); return; }

    const numero = ReigerHistorial.siguienteNumero();
    const moneda = input.monedaSalida;

    const datosPdf = {
      numero,
      cliente,
      direccion: $("fDireccion").value.trim(),
      ciudad: $("fCiudad").value.trim(),
      pais: $("fPais").value,
      condPago: $("fCondPago").value,
      fecha: $("fFecha").value,
      validez: $("fValidez").value,
      incoterm: $("fIncoterm").value,
      set: nombreSet,
      modalidad: input.modalidad,
      items: items.filter(it => it.codigo || it.descripcion),
      moneda,
      basePago: input.baseParaPlanDePago,
      calculo,
      contacto: CFG.contacto,
      banco: CFG.banco,
      notas: CFG.notas
    };

    const doc = ReigerPdf.generar(datosPdf);
    const nombreArchivo = ReigerPdf.nombreArchivo(numero, cliente, nombreSet);
    doc.save(nombreArchivo);

    // Snapshot completo del formulario, para poder "editar" esta cotización
    // más adelante (recargarla y generar una revisión con número nuevo).
    // No guarda el T.C. ni la tabla de descuentos: al editar se usan los
    // valores vigentes en ese momento, no los de cuando se cotizó.
    const snapshot = {
      cliente,
      direccion: $("fDireccion").value.trim(),
      ciudad: $("fCiudad").value.trim(),
      pais: $("fPais").value,
      condPago: $("fCondPago").value,
      fecha: $("fFecha").value,
      validez: $("fValidez").value,
      incoterm: $("fIncoterm").value,
      set: nombreSet,
      modalidad: input.modalidad,
      cantidadSets: input.cantidadSets,
      envioUnitarioUSD: input.envioUnitarioUSD,
      incluirEnvio: input.incluirEnvio,
      monedaSalida: input.monedaSalida,
      aplicaIva: input.aplicaIva,
      basePago: input.baseParaPlanDePago,
      porcentajeInicio: calculo.pctInicio,
      items: datosPdf.items.map(it => Object.assign({}, it))
    };

    const registro = {
      numero,
      fecha: $("fFecha").value,
      cliente,
      pais: $("fPais").value,
      modalidad: input.modalidad,
      set: nombreSet,
      total: Number(calculo.totalFinal.toFixed(2)),
      moneda,
      estado: "GENERADA",
      snapshot,
      // Datos exactos con los que se armó el PDF: permiten volver a descargarlo idéntico.
      pdfDatos: datosPdf
    };
    if (edicionRevisionDe) registro.revisionDe = edicionRevisionDe;
    ReigerHistorial.agregarRegistro(registro);
    $("fNConsulta").value = ReigerHistorial.siguienteNumero();

    const eraRevision = edicionRevisionDe;
    edicionRevisionDe = null;
    actualizarAvisoEdicion();

    alert(`Cotización N° ${numero} generada y descargada como:\n${nombreArchivo}` +
      (eraRevision ? `\n\n(Revisión de la cotización N° ${eraRevision}, que queda intacta en el historial.)` : ""));
  }

  // ==========================================================
  // Historial
  // ==========================================================
  function renderHistorial() {
    const tbody = $("tbodyHistorial");
    const lista = ReigerHistorial.obtenerTodos();
    tbody.innerHTML = lista.map(r => {
      const confirmada = r.estado === "CONFIRMADA";
      const botonCuenta = confirmada
        ? `<button type="button" class="ver-cuenta" data-numero="${r.numero}" title="Ver estado de cuenta">💰</button>`
        : `<button type="button" class="confirmar" data-numero="${r.numero}" title="Confirmar cotización y abrir su estado de cuenta">✔</button>`;
      // Editar solo está disponible si NO está confirmada: una vez
      // confirmada ya puede tener pagos cargados en su estado de cuenta,
      // y cambiarle el total/ítems la desincronizaría.
      const botonEditar = confirmada
        ? ""
        : `<button type="button" class="editar-cot" data-numero="${r.numero}" title="Editar (genera una cotización nueva como revisión, esta queda igual)">✎</button>`;
      const tagRevision = r.revisionDe
        ? `<div style="font-size:.65rem; color:#999; margin-top:2px;">rev. de ${r.revisionDe}</div>`
        : "";
      return `
      <tr>
        <td><span class="badge">${r.numero}</span>${tagRevision}</td>
        <td>${r.fecha || ""}</td>
        <td>${r.cliente || ""}</td>
        <td>${r.pais || ""}</td>
        <td>${r.modalidad || ""}</td>
        <td>${r.set || ""}</td>
        <td>${(r.total ?? 0).toLocaleString("es-AR", { minimumFractionDigits: 2 })}</td>
        <td>${r.moneda || ""}</td>
        <td>${r.estado || ""}</td>
        <td class="acciones-hist"><button type="button" class="descargar-pdf" data-numero="${r.numero}" title="Volver a descargar el PDF">📄</button> ${botonEditar} ${botonCuenta} <button type="button" class="eliminar" data-numero="${r.numero}" title="Eliminar esta cotización del historial">✕</button></td>
      </tr>
    `;
    }).join("") || `<tr><td colspan="10" style="text-align:center; color:#999; padding:1.5rem;">Todavía no generaste ninguna cotización.</td></tr>`;

    tbody.querySelectorAll("button.eliminar").forEach(btn => {
      btn.addEventListener("click", () => {
        const numero = Number(btn.dataset.numero);
        if (!confirm(`¿Eliminar la cotización N° ${numero} del historial? Esto no borra el PDF ya descargado, solo el registro.`)) return;
        ReigerHistorial.eliminarRegistro(numero);
        renderHistorial();
        renderConfirmados();
      });
    });

    tbody.querySelectorAll("button.confirmar").forEach(btn => {
      btn.addEventListener("click", () => {
        const numero = Number(btn.dataset.numero);
        const registro = ReigerHistorial.obtenerTodos().find(r => r.numero === numero);
        if (!registro) return;
        ReigerHistorial.actualizarRegistro(numero, { estado: "CONFIRMADA" });
        ReigerCuentas.confirmar(registro);
        renderHistorial();
        renderConfirmados();
        abrirCuenta(numero);
      });
    });
    tbody.querySelectorAll("button.ver-cuenta").forEach(btn => {
      btn.addEventListener("click", () => abrirCuenta(Number(btn.dataset.numero)));
    });
    tbody.querySelectorAll("button.editar-cot").forEach(btn => {
      btn.addEventListener("click", () => cargarParaEditar(Number(btn.dataset.numero)));
    });
    tbody.querySelectorAll("button.descargar-pdf").forEach(btn => {
      btn.addEventListener("click", () => descargarPdfDeRegistro(Number(btn.dataset.numero)));
    });
  }

  // Vuelve a descargar el PDF de una cotización del historial. Las generadas desde
  // esta versión guardan los datos exactos del PDF y salen idénticas. Las anteriores
  // se reconstruyen con el formulario guardado + precios y T.C. de hoy, y si el total
  // no coincide con el original se avisa antes de descargar.
  function descargarPdfDeRegistro(numero) {
    const r = ReigerHistorial.obtenerTodos().find(x => x.numero === numero);
    if (!r) return;
    let datos = r.pdfDatos;
    if (!datos) {
      const s = r.snapshot;
      if (!s) { alert("Esta cotización es muy antigua y no guardó los datos para rehacer el PDF."); return; }
      if (!excelData) { alert("Para rehacer el PDF de una cotización anterior hace falta cargar primero el Excel de precios."); return; }
      const precio = ReigerCalc.precioUnitarioSet(excelData.sets, s.set, s.modalidad);
      if (precio === null) { alert("El Excel cargado no tiene precio para ese set en esa modalidad."); return; }
      const input = {
        modalidad: s.modalidad, cantidadSets: s.cantidadSets, precioUnitarioUSD: precio, tablaDescuentos,
        envioUnitarioUSD: s.envioUnitarioUSD, incluirEnvio: s.incluirEnvio, monedaSalida: s.monedaSalida,
        dolarVenta: Number($("fDolarVenta").value) || 0,
        ivaPct: typeof excelData.ivaPct === "number" ? excelData.ivaPct : CFG.defaults.ivaPct,
        aplicaIva: s.aplicaIva !== false, baseParaPlanDePago: s.basePago, porcentajeInicio: s.porcentajeInicio
      };
      const calculo = ReigerCalc.calcular(input);
      const dif = Math.abs(calculo.totalFinal - r.total);
      if (dif > Math.max(0.01, Math.abs(r.total) * 0.001)) {
        const f = (v) => ReigerCalc.formatoMoneda(v, r.moneda);
        if (!confirm(`Esta cotización es anterior a la función de reimpresión exacta.\n\nTotal original: ${f(r.total)}\nTotal recalculado con precios y tipo de cambio de hoy: ${f(calculo.totalFinal)}\n\nEl PDF saldría con el total recalculado. ¿Descargarlo igual?`)) return;
      }
      datos = {
        numero: r.numero, cliente: s.cliente, direccion: s.direccion, ciudad: s.ciudad, pais: s.pais,
        condPago: s.condPago, fecha: s.fecha, validez: s.validez, incoterm: s.incoterm, set: s.set,
        modalidad: s.modalidad, items: s.items || [], moneda: s.monedaSalida, basePago: s.basePago, calculo,
        contacto: CFG.contacto, banco: CFG.banco, notas: CFG.notas
      };
    }
    ReigerPdf.generar(datos).save(ReigerPdf.nombreArchivo(datos.numero, datos.cliente, datos.set));
  }

  // Panel fijo a la derecha con los presupuestos ya CONFIRMADOS: tocar
  // uno abre directo su estado de cuenta (mismo modal que el botón 💰
  // del historial), para entrar a cargar/editar pagos sin tener que
  // pasar primero por "Ver historial".
  function renderConfirmados() {
    const cont = $("listaConfirmados");
    const lista = ReigerHistorial.obtenerTodos().filter(r => r.estado === "CONFIRMADA");

    if (!lista.length) {
      cont.innerHTML = `<div class="aviso" style="margin-top:0;">Todavía no hay presupuestos confirmados. Confirmá una cotización desde "Ver historial" para que aparezca acá.</div>`;
      return;
    }

    cont.innerHTML = lista.map(r => {
      const cuenta = ReigerCuentas.obtener(r.numero);
      const saldo = cuenta ? ReigerCuentas.calcularSaldo(cuenta).saldoPendiente : r.total;
      const alDia = saldo <= 0.01;
      return `
        <div class="confirmado-item" data-numero="${r.numero}" title="Abrir estado de cuenta">
          <div class="confirmado-item-top">
            <span class="badge">${r.numero}</span>
            <span class="confirmado-cliente">${r.cliente || "-"}</span>
          </div>
          <div class="confirmado-item-bottom">
            <span>${ReigerCalc.formatoMoneda(r.total, r.moneda)}</span>
            <span class="${alDia ? "confirmado-al-dia" : "confirmado-saldo"}">${alDia ? "Pagado" : "Saldo " + ReigerCalc.formatoMoneda(saldo, r.moneda)}</span>
          </div>
        </div>
      `;
    }).join("");

    cont.querySelectorAll(".confirmado-item").forEach(div => {
      div.addEventListener("click", () => abrirCuenta(Number(div.dataset.numero)));
    });
  }

  // ==========================================================
  // Editar una cotización ya generada (carga sus datos en el
  // formulario principal; al generar el PDF se crea una cotización
  // NUEVA como revisión — la original queda intacta en el historial).
  // ==========================================================
  function cargarParaEditar(numero) {
    const registro = ReigerHistorial.obtenerTodos().find(r => r.numero === numero);
    if (!registro) return;

    if (registro.estado === "CONFIRMADA") {
      alert("Esta cotización ya está confirmada y tiene un estado de cuenta asociado, así que no se puede editar (podría desincronizar los pagos ya cargados). Si necesitás mandarle otra versión al cliente, armá una cotización nueva desde cero.");
      return;
    }
    const snap = registro.snapshot;
    if (!snap) {
      alert("Esta cotización se generó antes de que existiera la edición y no tiene guardados todos sus datos, así que no se puede recargar en el formulario. Las que generes de ahora en más sí van a poder editarse.");
      return;
    }

    $("modalHistorial").classList.add("oculto");

    $("fCliente").value = snap.cliente || "";
    $("fDireccion").value = snap.direccion || "";
    $("fCiudad").value = snap.ciudad || "";
    $("fFecha").value = snap.fecha || "";
    $("fValidez").value = snap.validez || "";
    $("fIncoterm").value = snap.incoterm || "EXW";
    $("fCondPago").value = snap.condPago || "Transferencia";
    $("fModalidad").value = snap.modalidad || "Argentina";
    renderOpcionesPais();
    if (snap.pais) $("fPais").value = snap.pais;
    $("fSet").value = snap.set || "";
    $("fCantidadSets").value = snap.cantidadSets || 1;
    $("fEnvioUnitario").value = snap.envioUnitarioUSD ?? CFG.defaults.envioUnitarioUSD;
    $("fIncluirEnvio").value = snap.incluirEnvio ? "Sí" : "No";
    $("fMoneda").value = snap.monedaSalida || "USD";
    // Snapshots de antes de que existiera esta opción no tienen "aplicaIva"
    // guardado: se asume "Con IVA" (el comportamiento de siempre).
    $("fAplicaIva").value = snap.aplicaIva === false ? "no" : "si";
    $("fBasePago").value = snap.basePago || CFG.defaults.baseParaPlanDePago;
    $("fPorcInicio").value = snap.porcentajeInicio != null ? snap.porcentajeInicio : 50;

    items = (snap.items || []).map(it => Object.assign({}, it));

    edicionRevisionDe = numero;
    actualizarAvisoEdicion();
    actualizarVisibilidadDescuentos();
    actualizarVisibilidadIva();
    limitarItemsAlMaximo(); // recorta al máximo de la modalidad cargada y renderiza los ítems
    recalcularTodo();

    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function actualizarAvisoEdicion() {
    const aviso = $("avisoEdicion");
    if (edicionRevisionDe) {
      $("avisoEdicionTexto").textContent =
        `Editando una revisión de la cotización N° ${edicionRevisionDe}. Al generar el PDF se crea una cotización nueva con su propio número — la original no se modifica.`;
      aviso.classList.remove("oculto");
    } else {
      aviso.classList.add("oculto");
    }
  }

  // ==========================================================
  // Estado de cuenta (por cotización confirmada)
  // ==========================================================
  function abrirCuenta(numero) {
    cuentaAbiertaNumero = numero;
    $("fPagoFecha").valueAsDate = new Date();
    $("fPagoMonto").value = "";
    $("fPagoMedio").value = "Transferencia";
    $("fPagoNota").value = "";
    renderCuenta();
    $("modalCuenta").classList.remove("oculto");
  }

  function renderCuenta() {
    const cuenta = ReigerCuentas.obtener(cuentaAbiertaNumero);
    if (!cuenta) return;
    const { totalPagado, saldoPendiente } = ReigerCuentas.calcularSaldo(cuenta);

    let html = "";
    html += fila("Cliente", cuenta.cliente || "-");
    html += fila("Cotización N°", String(cuenta.numero));
    html += fila("Total cotizado", ReigerCalc.formatoMoneda(cuenta.total, cuenta.moneda));
    html += fila("Total pagado", ReigerCalc.formatoMoneda(totalPagado, cuenta.moneda));
    html += `<div class="fila final"><span>Saldo pendiente</span><span>${ReigerCalc.formatoMoneda(saldoPendiente, cuenta.moneda)}</span></div>`;
    $("cuentaResumen").innerHTML = html;

    const tbody = $("tbodyPagos");
    tbody.innerHTML = (cuenta.pagos || []).map((p, idx) => `
      <tr>
        <td>${p.fecha || ""}</td>
        <td>${p.medio || ""}</td>
        <td>${p.nota || ""}</td>
        <td>${ReigerCalc.formatoMoneda(Number(p.monto) || 0, cuenta.moneda)}</td>
        <td><button type="button" class="quitar-pago" data-idx="${idx}" title="Quitar este pago">✕</button></td>
      </tr>
    `).join("") || `<tr><td colspan="5" style="text-align:center; color:#999; padding:1rem;">Todavía no se cargó ningún pago.</td></tr>`;

    tbody.querySelectorAll("button.quitar-pago").forEach(btn => {
      btn.addEventListener("click", () => {
        ReigerCuentas.eliminarPago(cuentaAbiertaNumero, Number(btn.dataset.idx));
        renderCuenta();
        renderConfirmados();
      });
    });
  }

  // ---------------- Arranque ----------------
  document.addEventListener("DOMContentLoaded", initPin);
})();
