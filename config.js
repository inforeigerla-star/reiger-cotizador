/*
  CONFIGURACIÓN DE LA APP
  ------------------------------------------------------------------
  Editá estos valores antes de publicar la app (o cuando quieras
  cambiarlos). Este archivo se sirve tal cual al navegador: cualquiera
  que abra el link y mire el código fuente puede ver el PIN. No es
  seguridad real, es solo una traba para que no entre cualquiera que
  encuentre la URL por casualidad.
*/
window.REIGER_CONFIG = {
  // PIN de acceso (texto libre, podés poner letras y números)
  pin: "1982",

  // Datos de contacto que aparecen en el encabezado del PDF
  contacto: {
    email: "oficina@reigersuspensionla.com",
    telefono: "+ 54 9 3548 743-798"
  },

  // Datos bancarios que aparecen al pie del PDF
  banco: {
    nombre: "Banco GNB Paraguay S.A",
    swift: "BGNBPYPX",
    cuentaNumero: "0602645166",
    cuentaTitular: "JPO GROUP E.A.S"
  },

  // Notas legales que aparecen al pie del PDF
  notas: [
    "* No asumimos responsabilidad por multas adicionales, retenciones que excedan los plazos estimados o impuestos que no hayan sido previstos.",
    "* El precio del envío es un aproximado y puede variar."
  ],

  // Pestaña "Repuestos (manual)": valores por defecto (todos editables en
  // pantalla al armar cada cotización).
  repuestos: {
    recargoGastosFijosPct: 0,  // recargo por gastos fijos (% sobre subtotal de repuestos)
    envioUSD: 0,               // envío predeterminado (USD)
    transferenciaUSD: 0,       // costo por transferencia bancaria (USD)
    leyendaDuty: "Duty a cargo del cliente.",
    maxItems: 25
  },

  // Valores por defecto del panel de control
  defaults: {
    envioUnitarioUSD: 0,
    ivaPct: 0.21,
    validez: "Una semana",
    incoterm: "EXW",
    condPago: "Transferencia",
    monedaSalida: "USD",
    baseParaPlanDePago: "Precio sin IVA"
  },

  // Tabla de descuentos por cantidad de sets (modalidad "Sudamérica c/desc.")
  // Editable también desde la propia app (panel de control); esto es solo
  // el valor inicial la primera vez que se usa la app en un navegador.
  tablaDescuentos: {
    1: 0, 2: 0.02, 3: 0.03, 4: 0.04, 5: 0.05,
    6: 0.06, 7: 0.07, 8: 0.08, 9: 0.09, 10: 0.10,
    11: 0.11, 12: 0.12, 13: 0.13, 14: 0.14, 15: 0.15,
    16: 0.16, 17: 0.17, 18: 0.18, 19: 0.19, 20: 0.20
  },

  // Máximo de ítems por cotización (igual que en el Excel actual)
  maxItems: {
    normal: 12,          // modalidad "Argentina" o "Sudamérica"
    conDescuento: 8      // modalidad "Sudamérica c/desc."
  },

  paises: [
    "Argentina","Bolivia","Brasil","Canadá","Chile","Colombia","Costa Rica",
    "Cuba","Ecuador","El Salvador","Estados Unidos","Guatemala","Haití",
    "Honduras","Jamaica","México","Nicaragua","Panamá","Paraguay","Perú",
    "Puerto Rico","República Dominicana","Trinidad y Tobago","Uruguay","Venezuela"
  ],

  // Lista de País que se usa en vez de la de arriba cuando la modalidad
  // es "Sudamérica" o "Sudamérica c/desc.": solo países sudamericanos,
  // más "Miami" (destino habitual de envío/consolidación para esos
  // pedidos, no es un país pero se usa igual en ese campo).
  paisesSudamerica: [
    "Argentina","Bolivia","Brasil","Chile","Colombia","Ecuador",
    "Paraguay","Perú","Uruguay","Venezuela","Miami"
  ]
};
