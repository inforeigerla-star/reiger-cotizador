/*
  rentabilidad.js
  ------------------------------------------------------------------
  Panel INTERNO (no sale en ningún PDF) que muestra cuánto se gana
  realmente según el descuento que da el proveedor y el que se le hace
  al cliente. Usa la misma fórmula de costo del Excel ("Precios"):

    costo de origen = lista Reiger × (1 – desc. proveedor) × factor (E1)
    Argentina:  costo = origen + envío + gastos fijos
    Exterior:   costo = origen + gastos fijos   (el flete se cobra aparte)

  El margen es SOBRE EL PRECIO DE VENTA (igual que el 22 % / 20 % del Excel):
    margen = (precio – costo) / precio

  Todo en USD, para el set y la cantidad de sets de la cotización actual.
*/

const ReigerRentab = (function () {
  const $ = (id) => document.getElementById(id);
  const usd = (v) => (isFinite(v) ? v : 0).toLocaleString("es-AR", { maximumFractionDigits: 0 });
  const pct = (v) => (isFinite(v) ? (v * 100).toLocaleString("es-AR", { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : "–") + "%";
  const num = (v) => Number(v) || 0;

  let obtenerContexto = null;
  let iniciado = false;

  // Costo de UN set (USD) con un descuento de proveedor dado (decimal: 0.15).
  function costoUnitario(set, costeo, esArg, dp) {
    // Si el Excel trae el costo actual de esa fila, se parte de ahí (respeta ajustes manuales)
    // y solo se corrige la parte que cambia con el descuento del proveedor.
    const baseExcel = esArg ? set.costoArg : set.costoExt;
    if (baseExcel != null && isFinite(costeo.descProv)) {
      return baseExcel + set.lista * costeo.factor * (costeo.descProv - dp);
    }
    const origen = set.lista * (1 - dp) * costeo.factor;
    if (esArg) return origen + (set.envio || 0) + (set.fijosArg || 0);
    return origen + (set.fijosExt != null ? set.fijosExt : (set.fijosArg || 0));
  }

  // Escenario: devuelve precio, ganancia y margen del pedido completo.
  function escenario(ctx, dp, dc, listaFija, margenObj) {
    const esArg = ReigerCalc.esVentaArgentina(ctx.modalidad);
    const costo = costoUnitario(ctx.set, ctx.costeo, esArg, dp);
    const lista = listaFija ? ctx.precioLista : costo / (1 - margenObj);
    const precio = lista * (1 - dc);
    const cant = ctx.cantidad;
    return {
      costo, lista, precio,
      costoTotal: costo * cant,
      ventaTotal: precio * cant,
      ganancia: (precio - costo) * cant,
      margen: precio > 0 ? (precio - costo) / precio : NaN,
      // descuento máximo al cliente que todavía deja el margen objetivo
      descMax: lista > 0 ? 1 - costo / ((1 - margenObj) * lista) : NaN
    };
  }

  function leerLista(prefijo, n) {
    const out = [];
    for (let i = 0; i < n; i++) out.push(num($(prefijo + i).value) / 100);
    return out;
  }

  function refrescar() {
    if (!iniciado || !obtenerContexto) return;
    const ctx = obtenerContexto();
    const resumen = $("rtResumen"), tabla = $("rtTabla"), nota = $("rtNota");
    tabla.innerHTML = "";

    if (!ctx.set || !ctx.costeo || ctx.precioLista == null) {
      resumen.innerHTML = `<div class="aviso">Elegí un set (y cargá el Excel) para ver la rentabilidad.</div>`;
      nota.textContent = "";
      return;
    }
    if (!(ctx.set.lista > 0) || !(ctx.costeo.factor > 0)) {
      resumen.innerHTML = `<div class="aviso" style="color:#b3261e;">Este Excel guardado no trae los datos de costo. Volvé a cargar el archivo en "Base de datos (Excel)" para habilitar este panel.</div>`;
      nota.textContent = "";
      return;
    }

    const esArg = ReigerCalc.esVentaArgentina(ctx.modalidad);
    const margenObj = esArg ? ctx.costeo.margenArg : ctx.costeo.margenExt;
    const listaFija = $("rtLista").value === "fija";
    const minimo = num($("rtMin").value) / 100;

    // --- Resumen: la cotización actual con el descuento REAL del proveedor (el que se cargue arriba;
    // si está vacío, el del Excel) y el descuento actual al cliente.
    const provTexto = $("rtProvReal").value;
    const dpReal = provTexto === "" ? ctx.costeo.descProv : Math.max(0, num(provTexto) / 100);
    const hoy = escenario(ctx, dpReal, ctx.descCliente, true, margenObj);
    const claseHoy = hoy.margen >= margenObj - 0.0005 ? "ok" : (hoy.margen >= minimo ? "medio" : "mal");
    resumen.innerHTML = `
      <div class="rt-hoy ${claseHoy}">
        <div><span>Costo total</span><b>USD ${usd(hoy.costoTotal)}</b></div>
        <div><span>Venta total (desc. cliente ${pct(ctx.descCliente)})</span><b>USD ${usd(hoy.ventaTotal)}</b></div>
        <div><span>Desc. proveedor usado</span><b>${pct(dpReal)}${provTexto === "" ? " (Excel)" : ""}</b></div>
        <div><span>Ganancia de esta cotización</span><b>USD ${usd(hoy.ganancia)} · ${pct(hoy.margen)}</b></div>
        <div><span>Margen objetivo del Excel</span><b>${pct(margenObj)}</b></div>
      </div>`;

    // --- Matriz: filas = desc. proveedor, columnas = desc. cliente
    const provs = leerLista("rtProv", 4);
    const clis = leerLista("rtCli", 5);
    let html = `<thead><tr><th>Prov.</th>${clis.map(c => `<th>Cli. ${Math.round(c * 1000) / 10}%</th>`).join("")}<th title="Descuento máximo al cliente que mantiene el margen objetivo">Máx. desc.</th></tr></thead><tbody>`;
    provs.forEach(dp => {
      const base = escenario(ctx, dp, 0, listaFija, margenObj);
      html += `<tr><th>${Math.round(dp * 1000) / 10}%</th>`;
      clis.forEach(dc => {
        const e = escenario(ctx, dp, dc, listaFija, margenObj);
        const clase = e.margen >= margenObj - 0.0005 ? "ok" : (e.margen >= minimo ? "medio" : "mal");
        html += `<td class="${clase}"><b>${pct(e.margen)}</b><small>${usd(e.ganancia)}</small></td>`;
      });
      html += `<td class="maxd"><b>${isFinite(base.descMax) ? pct(Math.max(0, base.descMax)) : "–"}</b></td></tr>`;
    });
    html += "</tbody>";
    tabla.innerHTML = html;

    nota.innerHTML =
      `Cada celda: <b>margen %</b> sobre el precio de venta y, abajo, <b>ganancia en USD</b> del pedido (${ctx.cantidad} set/s). ` +
      `Verde = alcanza el margen objetivo (${pct(margenObj)}); amarillo = entre el mínimo y el objetivo; rojo = por debajo del mínimo. ` +
      (esArg ? "Costo incluye envío y gastos fijos. " : "Costo sin flete (se cobra aparte al cliente); si ese flete te cuesta más de lo que cobrás, tu margen real es menor. ") +
      (listaFija ? "Lista de precios fija: se mantiene el precio del Excel aunque cambie el proveedor." : "Lista recalculada: el precio base se ajusta para mantener el margen objetivo antes del descuento al cliente.");
  }

  function init(fnContexto) {
    obtenerContexto = fnContexto;
    iniciado = true;
    const ids = ["rtLista", "rtMin", "rtProvReal"];
    for (let i = 0; i < 4; i++) ids.push("rtProv" + i);
    for (let i = 0; i < 5; i++) ids.push("rtCli" + i);
    ids.forEach(id => $(id).addEventListener("input", refrescar));
    refrescar();
  }

  return { init, refrescar, costoUnitario, escenario };
})();
