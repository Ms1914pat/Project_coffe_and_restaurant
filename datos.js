// Datos y reglas de la app. Todo se guarda en la tablet (IndexedDB).
const MEDIOS=["Efectivo","Tarjeta","Transferencia"];
const SOLO_ADMIN=["anular","producto","quitar_producto","mesa","mover_mesa","quitar_mesa","config","usuario","quitar_usuario","quitar_gasto","insumo","quitar_insumo","entrada","ajuste","receta","restaurar"];
const dos=n=>String(n).padStart(2,"0");
const ahora=()=>{const d=new Date();return `${d.getFullYear()}-${dos(d.getMonth()+1)}-${dos(d.getDate())} ${dos(d.getHours())}:${dos(d.getMinutes())}:${dos(d.getSeconds())}`};
const nuevaBase=()=>({version:1,seq:100,config:{negocio:"Cafetería",cajero_quita:"1",ultimo_respaldo:"",recuperacion:""},
  mesas:[1,2,3,4,5,6,7,8].map(i=>({id:i,nombre:"Mesa "+i,x:null,y:null})),
  productos:[],cuentas:[],usuarios:[],caja:{},gastos:[],insumos:[],receta:[],movimientos:[]});

let conexion;
function abrirDB(){
  return conexion??=new Promise((ok,mal)=>{
    const r=indexedDB.open("cafeteria",1);
    r.onupgradeneeded=()=>r.result.createObjectStore("datos");
    r.onsuccess=()=>ok(r.result); r.onerror=()=>mal(r.error);
  });
}
// Lee, modifica y guarda en una sola transacción: o se guarda todo o nada.
async function transaccion(fn){
  const db=await abrirDB();
  return new Promise((ok,mal)=>{
    const t=db.transaction("datos","readwrite"), almacen=t.objectStore("datos"), r=almacen.get("base");
    let salida,error;
    r.onsuccess=()=>{
      try{const base=r.result||nuevaBase(), res=fn(base)||{}; almacen.put(res.reemplazo||base,"base"); salida=res}
      catch(e){error=e;t.abort()}
    };
    t.oncomplete=()=>ok(salida);
    t.onabort=t.onerror=()=>mal(error||t.error);
  });
}
async function leer(){let b;await transaccion(x=>{b=x});return b}

const hex=b=>[...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,"0")).join("");
async function cifrar(clave,sal){
  if(String(clave).length<4)throw new Error("La contraseña debe tener al menos 4 caracteres");
  sal??=hex(crypto.getRandomValues(new Uint8Array(16)));
  const k=await crypto.subtle.importKey("raw",new TextEncoder().encode(clave),"PBKDF2",false,["deriveBits"]);
  const bits=await crypto.subtle.deriveBits({name:"PBKDF2",hash:"SHA-256",iterations:200000,salt:new Uint8Array(sal.match(/../g).map(h=>parseInt(h,16)))},k,256);
  return sal+"$"+hex(bits);
}
const coincide=async(clave,guardada)=>String(clave).length>=4&&await cifrar(clave,guardada.split("$")[0])===guardada;

const falla=m=>{throw new Error(m)};
const texto=v=>String(v??"").trim()||falla("Falta completar un campo");
function numero(v,entero){
  const n=Number(String(v).replace(",","."));
  if(String(v).trim()===""||!(n>=0&&n<=1e9)||(entero&&!Number.isInteger(n)))falla("Cantidad no válida");
  return n;
}

async function entrar(usuario,clave){
  const u=(await leer()).usuarios.find(u=>u.usuario===texto(usuario).toLowerCase());
  if(!u||!await coincide(clave,u.clave))falla("Usuario o contraseña incorrectos");
  return u.id;
}
const nuevoCodigo=()=>hex(crypto.getRandomValues(new Uint8Array(5))).toUpperCase();
async function crearAdmin(usuario,clave){
  const nombre=texto(usuario).toLowerCase(), cifrada=await cifrar(clave), codigo=nuevoCodigo(), guardado=await cifrar(codigo);
  await transaccion(b=>{
    if(b.usuarios.length)falla("El administrador ya existe");
    b.usuarios.push({id:++b.seq,usuario:nombre,clave:cifrada,rol:"admin"}); b.config.recuperacion=guardado;
  });
  return codigo;
}
async function renovarCodigo(uid){
  const codigo=nuevoCodigo(), guardado=await cifrar(codigo);
  await transaccion(b=>{if(!b.usuarios.some(u=>u.id===uid&&u.rol==="admin"))falla("Solo el administrador puede hacer esto");b.config.recuperacion=guardado});
  return codigo;
}
async function recuperar(codigo,usuario,clave){
  const b0=await leer();
  if(!b0.config.recuperacion||!await coincide(String(codigo).trim().toUpperCase(),b0.config.recuperacion))falla("Código de recuperación incorrecto");
  const nombre=texto(usuario).toLowerCase(), cifrada=await cifrar(clave);
  await transaccion(b=>{
    const u=b.usuarios.find(u=>u.usuario===nombre&&u.rol==="admin")||falla("No hay un administrador con ese usuario");
    u.clave=cifrada;
  });
}

async function accion(nombre,d,uid){
  // el cifrado es asíncrono: se hace antes de abrir la transacción
  let cifrada;
  if(nombre==="usuario")cifrada=await cifrar(d.clave);
  if(nombre==="mi_clave"){
    const u=(await leer()).usuarios.find(u=>u.id===uid);
    if(!u||!await coincide(d.actual,u.clave))falla("La contraseña actual no es correcta");
    cifrada=await cifrar(d.nueva);
  }
  return transaccion(b=>{
    const yo=b.usuarios.find(u=>u.id===uid)||falla("Inicie sesión de nuevo"), admin=yo.rol==="admin";
    if(SOLO_ADMIN.includes(nombre)&&!admin)falla("Solo el administrador puede hacer esto");
    const hoy=ahora().slice(0,10), id=Number(d.id);
    const abierta=i=>b.cuentas.find(c=>c.id===i&&c.estado==="abierta")||falla("La cuenta ya no está abierta");
    const linea=i=>{for(const c of b.cuentas){const it=c.items.find(x=>x.id===i);if(it){abierta(c.id);return [c,it]}}falla("El producto ya no está en la cuenta")};
    const insumo=i=>b.insumos.find(x=>x.id===i&&x.activo)||falla("El insumo no existe");
    const mover=(i,tipo,cantidad)=>{i.stock=Math.round((i.stock+cantidad)*1000)/1000;b.movimientos.push({id:++b.seq,insumo_id:i.id,fecha:ahora(),tipo,cantidad,usuario:yo.usuario})};
    switch(nombre){
    case "agregar":{
      const m=b.mesas.find(m=>m.id===d.mesa_id), p=b.productos.find(p=>p.id===d.producto_id&&p.activo);
      if(!m||!p)falla("Mesa o producto no existe");
      let c=b.cuentas.find(c=>c.mesa===m.nombre&&c.estado==="abierta");
      if(!c)b.cuentas.push(c={id:++b.seq,mesa:m.nombre,estado:"abierta",abierta:ahora(),cerrada:null,medio:null,items:[]});
      const it=c.items.find(i=>i.producto_id===p.id&&i.precio===p.precio&&!i.nota);
      if(it)it.cantidad++; else c.items.push({id:++b.seq,producto_id:p.id,nombre:p.nombre,precio:p.precio,cantidad:1,confirmada:0,nota:""});
      break}
    case "cantidad":{
      const [c,it]=linea(d.item_id);
      if(d.cambio<=0&&it.cantidad<=it.confirmada&&!admin&&b.config.cajero_quita!=="1")falla("Solo el administrador puede quitar productos de una cuenta");
      it.cantidad+=d.cambio>0?1:-1; it.confirmada=Math.min(it.confirmada,it.cantidad);
      if(it.cantidad<=0)c.items=c.items.filter(x=>x!==it);
      break}
    case "nota": linea(d.item_id)[1].nota=String(d.nota??"").trim().slice(0,100); break;
    case "confirmar": abierta(d.cuenta_id).items.forEach(i=>i.confirmada=i.cantidad); break;
    case "cobrar":{
      const c=abierta(d.cuenta_id);
      if(!MEDIOS.includes(d.medio))falla("Medio de pago no válido");
      if(!c.items.length)falla("La cuenta está vacía");
      if(c.items.some(i=>i.cantidad>i.confirmada))falla("Primero confirme el pedido");
      Object.assign(c,{estado:"pagada",cerrada:ahora(),medio:d.medio});
      const gasto={};
      for(const i of c.items)for(const r of b.receta.filter(r=>r.producto_id===i.producto_id))gasto[r.insumo_id]=(gasto[r.insumo_id]||0)+r.cantidad*i.cantidad;
      for(const k in gasto){const s=b.insumos.find(x=>x.id===+k&&x.activo);if(s)mover(s,"venta",-gasto[k])}
      break}
    case "anular": Object.assign(abierta(d.cuenta_id),{estado:"anulada",cerrada:ahora()}); break;
    case "producto":{
      const precio=numero(d.precio,true)||falla("El precio debe ser mayor que cero");
      const v={nombre:texto(d.nombre),categoria:texto(d.categoria),precio};
      if(d.id)Object.assign(b.productos.find(p=>p.id===id),v); else b.productos.push({id:++b.seq,activo:1,...v});
      break}
    case "quitar_producto": b.productos.find(p=>p.id===id).activo=0; break;
    case "mesa":{
      const n=texto(d.nombre);
      if(b.mesas.some(m=>m.nombre===n))falla("Ya existe una mesa con ese nombre");
      b.mesas.push({id:++b.seq,nombre:n,x:null,y:null}); break}
    case "mover_mesa": Object.assign(b.mesas.find(m=>m.id===id),{x:Math.min(numero(d.x,true),3000),y:Math.min(numero(d.y,true),3000)}); break;
    case "quitar_mesa":{
      const m=b.mesas.find(m=>m.id===id);
      if(b.cuentas.some(c=>c.mesa===m?.nombre&&c.estado==="abierta"))falla("La mesa tiene una cuenta abierta");
      b.mesas=b.mesas.filter(x=>x!==m); break}
    case "config": b.config.negocio=texto(d.negocio); b.config.cajero_quita=d.cajero_quita?"1":"0"; return {mensaje:"Configuración guardada"};
    case "usuario":{
      const n=texto(d.usuario).toLowerCase();
      if(!["admin","cajero"].includes(d.rol))falla("Rol no válido");
      if(b.usuarios.some(u=>u.usuario===n))falla("Ese usuario ya existe");
      b.usuarios.push({id:++b.seq,usuario:n,clave:cifrada,rol:d.rol}); break}
    case "quitar_usuario":
      if(id===yo.id)falla("No puede borrar su propio usuario");
      b.usuarios=b.usuarios.filter(u=>u.id!==id); break;
    case "mi_clave": yo.clave=cifrada; return {mensaje:"Contraseña cambiada"};
    case "base": case "contado":{
      const valor=numero(d.valor,true), k=b.caja[hoy]??={base:null,contado:null};
      if(nombre==="base"&&!admin&&k.base!==null)falla("Solo el administrador puede cambiar la base ya registrada");
      k[nombre]=valor; break}
    case "gasto":{
      const valor=numero(d.valor,true)||falla("Escriba el valor del gasto");
      b.gastos.push({id:++b.seq,fecha:hoy,concepto:texto(d.concepto),valor,usuario:yo.usuario}); break}
    case "quitar_gasto": b.gastos=b.gastos.filter(g=>g.id!==id); break;
    case "insumo":{
      const n=texto(d.nombre), v={unidad:texto(d.unidad),minimo:numero(d.minimo),activo:1};
      const previo=b.insumos.find(i=>i.nombre===n);
      if(previo)Object.assign(previo,v); else b.insumos.push({id:++b.seq,nombre:n,stock:0,...v});
      break}
    case "quitar_insumo": insumo(id).activo=0; b.receta=b.receta.filter(r=>r.insumo_id!==id); break;
    case "entrada": mover(insumo(id),"entrada",numero(d.cantidad)); break;
    case "ajuste":{const i=insumo(id);mover(i,"ajuste",numero(d.cantidad)-i.stock);break}
    case "receta":{
      const p=Number(d.producto_id), i=insumo(Number(d.insumo_id)).id, cantidad=numero(d.cantidad);
      b.receta=b.receta.filter(r=>r.producto_id!==p||r.insumo_id!==i);
      if(cantidad)b.receta.push({producto_id:p,insumo_id:i,cantidad});
      break}
    case "restaurar":{
      const n=d.datos;
      if(n?.version!==1||!n.config||!["mesas","productos","cuentas","usuarios","gastos","insumos","receta","movimientos"].every(k=>Array.isArray(n[k]))||!n.usuarios.some(u=>u.rol==="admin"))falla("El archivo no es un respaldo válido");
      return {reemplazo:n,mensaje:"Respaldo restaurado. Inicie sesión con los usuarios del respaldo."}}
    default: falla("Acción desconocida");
    }
  });
}

async function estado(fecha,uid){
  const b=await leer(), u=b.usuarios.find(u=>u.id===uid);
  if(!u)return {sinSesion:true,primero:!b.usuarios.length};
  const activos=new Set(b.insumos.filter(i=>i.activo).map(i=>i.id)), orden=(x,y)=>x.localeCompare(y,"es");
  return {yo:{id:u.id,usuario:u.usuario,rol:u.rol},hoy:ahora().slice(0,10),medios:MEDIOS,config:b.config,mesas:b.mesas,
    productos:b.productos.filter(p=>p.activo).sort((x,y)=>orden(x.categoria,y.categoria)||orden(x.nombre,y.nombre)),
    cuentas:b.cuentas.filter(c=>c.estado==="abierta"),
    pagadas:b.cuentas.filter(c=>c.estado==="pagada"&&c.cerrada.startsWith(fecha)).sort((x,y)=>orden(y.cerrada,x.cerrada))
      .map(c=>({...c,total:c.items.reduce((s,i)=>s+i.precio*i.cantidad,0)})),
    caja:b.caja[fecha]||{base:null,contado:null}, gastos:b.gastos.filter(g=>g.fecha===fecha),
    insumos:b.insumos.filter(i=>i.activo).sort((x,y)=>orden(x.nombre,y.nombre)), receta:b.receta,
    movimientos:b.movimientos.filter(m=>activos.has(m.insumo_id)).slice(-50).reverse().map(m=>{const i=b.insumos.find(i=>i.id===m.insumo_id);return {...m,nombre:i.nombre,unidad:i.unidad}}),
    usuarios:u.rol==="admin"?b.usuarios.map(({id,usuario,rol})=>({id,usuario,rol})):[]};
}
