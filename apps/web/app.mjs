const status = document.getElementById('status');
const refresh = document.getElementById('refresh');
const fields = ['timezone', 'started', 'engine'];
async function update() {
  refresh.disabled = true;
  status.textContent = 'Checking local service…';
  status.dataset.state = 'loading';
  try {
    const response = await fetch('/api/v1/health', { signal: AbortSignal.timeout(5000), cache: 'no-store' });
    if (!response.ok) throw new Error('Service unavailable');
    const health = await response.json();
    if (health.status !== 'ready' || health.service !== 'radiolab-pro') throw new Error('Unexpected response');
    status.textContent = 'Local service ready';
    status.dataset.state = 'ready';
    document.getElementById('timezone').textContent = health.timezone;
    document.getElementById('started').textContent = new Date(health.startedAt).toLocaleString();
    document.getElementById('engine').textContent = health.engine === 'not-installed' ? 'Not installed' : health.engine;
  } catch {
    status.textContent = 'Local service unavailable. Check the application host.';
    status.dataset.state = 'error';
    for (const field of fields) document.getElementById(field).textContent = '—';
  } finally {
    refresh.disabled = false;
  }
}
refresh.addEventListener('click', update);
void update();
