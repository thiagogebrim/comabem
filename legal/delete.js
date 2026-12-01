import { configuration } from './support.js';

const request = document.querySelector('#request');
const verify = document.querySelector('#verify');
const status = document.querySelector('#status');
const emailField = document.querySelector('#email');
const codeField = document.querySelector('#code');

async function start() {
  const config = await configuration();
  const send = (path, payload, token) => fetch(config.supabaseUrl + path, {
    method: 'POST',
    headers: {
      apikey: config.publishableKey,
      'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    },
    body: JSON.stringify(payload),
  });
  async function submit(event, operation) {
    event.preventDefault();
    const button = event.submitter ?? event.currentTarget.querySelector('button');
    button.disabled = true;
    status.textContent = 'Aguarde…';
    try { await operation(); }
    catch (error) { status.textContent = error instanceof Error ? error.message : 'Tente novamente.'; }
    finally { button.disabled = false; }
  }
  let email = '';
  request.addEventListener('submit', event => void submit(event, async () => {
    email = emailField.value.trim().toLowerCase();
    const result = await send('/auth/v1/otp', { email, create_user: false });
    if (!result.ok) throw new Error('Não foi possível enviar o código. Confira o e-mail ou aguarde e tente novamente.');
    request.hidden = true;
    verify.hidden = false;
    codeField.focus();
    status.textContent = 'Código enviado. Confira a caixa de entrada e o spam.';
  }));
  verify.addEventListener('submit', event => void submit(event, async () => {
    const result = await send('/auth/v1/verify', { email, token: codeField.value.trim(), type: 'email' });
    if (!result.ok) throw new Error('Código inválido ou expirado.');
    const { access_token: token } = await result.json();
    const resultDelete = await send('/functions/v1/delete-account', { confirm: true }, token);
    if (!resultDelete.ok) throw new Error('Não foi possível excluir a conta. Solicite um novo código ou fale com o suporte.');
    verify.hidden = true;
    status.textContent = 'Sua conta foi excluída.';
  }));
  document.querySelector('#restart').addEventListener('click', () => {
    verify.hidden = true;
    verify.reset();
    request.hidden = false;
    status.textContent = '';
    emailField.focus();
  });
  request.hidden = false;
}

start().catch(() => { status.textContent = 'O serviço de exclusão ainda não está configurado.'; });

