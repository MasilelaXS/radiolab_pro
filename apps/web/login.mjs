import { installIcons } from './icons.mjs';
installIcons();
const form=document.getElementById('login-form'),password=document.getElementById('password'),submit=document.getElementById('login-submit'),status=document.getElementById('login-status');
form.addEventListener('submit',async event=>{
  event.preventDefault();submit.disabled=true;status.textContent='Signing in…';
  try{
    const r=await fetch('/api/v1/auth/login',{method:'POST',mode:'same-origin',referrerPolicy:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({password:password.value}),cache:'no-store',signal:AbortSignal.timeout(15000)});
    const d=await r.json();if(!r.ok)throw Error(d.error||'Sign in failed.');
    location.replace('/');
  }catch(e){status.textContent=e.message;password.value='';password.focus();}
  finally{submit.disabled=false;}
});
