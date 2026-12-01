export async function configuration() {
  const response = await fetch('config.json', { cache: 'no-store' });
  if (!response.ok) throw new Error('Eventos ainda não está configurado.');
  const config = await response.json();
  for (const link of document.querySelectorAll('[data-support]')) link.href = 'mailto:' + config.supportEmail;
  for (const label of document.querySelectorAll('[data-operator]')) label.textContent = config.operator;
  return config;
}

if (document.querySelector('[data-operator]')) {
  configuration().catch(() => {
    document.querySelector('[data-operator]').textContent = 'operador ainda não configurado';
  });
}

