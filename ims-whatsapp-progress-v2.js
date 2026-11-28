/* IMS WhatsApp Campaign Manager V2 - Live Progress */
(() => {
  'use strict';

  if (window.imsCampaignProgressV2) return;
  window.imsCampaignProgressV2 = true;

  const $ = id => document.getElementById(id);
  let busy = false;
  let controlling = false;
  let snapshot = null;
  const commands = ['start','pause','resume','stop'];
  function allowed(command) {
    const d = snapshot;
    if (!d || d.campaign?.id !== $('reportCampaign')?.value) return false;
    const w = d.worker?.worker_status;
    const ready = d.v2_sending_enabled === true && Number(d.unresolved_attempts) === 0;
    if (command === 'start') return ready && !w && d.campaign.status === 'draft' && Number(d.health?.pending_contacts) > 0;
    if (command === 'resume') return ready && w === 'paused' && d.worker.pause_reason === 'MANUAL_PAUSE';
    if (command === 'pause') return ['queued','running'].includes(w);
    return ['queued','running','paused'].includes(w);
  }
  function updateControls() {
    for (const command of commands) {
      const button = $('ims-v2-' + command);
      if (button) button.disabled = busy || controlling || !allowed(command);
    }
  }
  async function control(command) {
    if (busy || controlling || !allowed(command)) return;
    const id = snapshot.campaign.id;
    const name = snapshot.campaign.campaign_name;
    const detail = command === 'stop' ? 'Stop permanently? This campaign cannot be resumed.' : command === 'pause' ? 'Pause new sends? In-flight requests may finish.' : 'Confirm sending approved marketing messages to eligible opted-in contacts?';
    if (!window.confirm(name + '\n' + detail)) return;
    controlling = true;
    updateControls();
    const feedback = $('ims-v2-control-result');
    feedback.textContent = 'Submitting ' + command + '...';
    try {
      const {data,error} = await supabaseClient.functions.invoke('ims-whatsapp-admin', {body:{action:'campaign_worker_control_v2',campaign_id:id,command,confirmation:'CONFIRM_V2_CAMPAIGN_CONTROL'}});
      if (error) {
        let body; try { body = await error.context?.json?.(); } catch (_) {}
        throw new Error(body?.error || body?.result || error.message || 'Request failed');
      }
      if (data?.success !== true || data?.admin !== true) throw new Error(data?.error || data?.result || 'Control not confirmed');
      feedback.textContent = name + ': ' + data.result;
    } catch(e) {
      feedback.textContent = name + ': ' + (e.message || String(e)) + '. Check status before retrying.';
    } finally {
      snapshot = null;
      controlling = false;
      updateControls();
      await refreshV2();
    }
  }

  async function refreshV2() {
    const id = $('reportCampaign')?.value;
    const panel = $('ims-v2-progress');

    if (!panel || busy || controlling || panel.offsetWidth === 0) return;

    if (!id) {
      snapshot = null;
      updateControls();
      $('ims-v2-status').textContent =
        'Select a saved campaign.';
      $('ims-v2-counts').textContent = '';
      $('ims-v2-bar').style.width = '0%';
      return;
    }

    busy = true;
    updateControls();

    try {
      const { data, error } =
        await supabaseClient.functions.invoke(
          'ims-whatsapp-admin',
          {
            body: {
              action: 'campaign_worker_status_v2',
              campaign_id: id
            }
          }
        );

      if (error) throw error;

      if (!data?.success || !data?.admin) {
        throw new Error(
          data?.error || 'Admin verification failed'
        );
      }

      if ($('reportCampaign')?.value !== id || data.campaign?.id !== id) return;
      snapshot = data;

      const h = data.health || {};
      const w = data.worker || {};

      const ex = data.exclusions;

      $('ims-v2-exclusions').textContent = ex
        ? 'Auto Excluded: ' +
          Number(ex.excluded_contacts || 0) +
          ' | STOP Blocked: ' +
          Number(ex.stop_blocked_contacts || 0) +
          ' | Remaining Potential: ' +
          Number(ex.remaining_contacts || 0)
        : 'Exclusion data unavailable';
      
      const total = Number(h.total_contacts || 0);
      const pending = Number(h.pending_contacts || 0);
      const processed = Math.max(0, total - pending);

      const percent = total
        ? Math.min(100, Math.round(processed * 100 / total))
        : 0;

      $('ims-v2-status').textContent =
        'Campaign: ' + data.campaign.campaign_name +
        ' | Worker: ' + (w.worker_status || 'Not connected');

      $('ims-v2-counts').textContent =
        'Processed: ' + processed + ' / ' + total +
        ' (' + percent + '%)';

      $('ims-v2-bar').style.width = percent + '%';

      const fields = {
        total: total,
        pending: pending,
        accepted: h.accepted_contacts,
        delivered: h.delivered_contacts,
        read: h.read_contacts,
        failed: h.failed_contacts,
        skipped: h.skipped_contacts
      };

      for (const [key, value] of Object.entries(fields)) {
        $('ims-v2-' + key).textContent = Number(value || 0);
      }

      $('ims-v2-health').textContent =
        'Failure rate: ' + Number(h.failure_rate || 0) + '%' +
        ' | Unresolved attempts: ' +
        Number(data.unresolved_attempts || 0);

      $('ims-v2-heartbeat').textContent =
        'Last heartbeat: ' +
        (w.last_heartbeat_at
          ? new Date(w.last_heartbeat_at).toLocaleString('en-IN')
          : 'Not started');

      $('ims-v2-notice').textContent =
        (data.v2_sending_enabled === true ? 'Background worker: ENABLED' : 'Background worker: NOT ACTIVATED') +
        (w.pause_reason ? ' | ' + w.pause_reason : '') + (w.last_error ? ' | ' + w.last_error : '') + (!w.worker_status && data.campaign.status !== 'draft' ? ' | Historical campaign: no V2 worker attached.' : '');

    } catch (e) {
      snapshot = null;
      $('ims-v2-notice').textContent =
        'V2 status error: ' + (e.message || String(e));
    } finally {
      busy = false;
      updateControls();
    }
  }

  function init() {
    const toolbar = $('reportCampaign')?.closest('.report-toolbar');
    const campaign = $('reportCampaign');

    if (!toolbar || !campaign) return false;
    if ($('ims-v2-progress')) return true;

    const panel = document.createElement('section');

    panel.id = 'ims-v2-progress';

    panel.style.cssText =
      'margin:16px 0;padding:18px;' +
      'border:1px solid #cbd5e1;' +
      'border-radius:12px;background:#f0fdf4;';

    const cards = [
      ['total', 'Total Contacts'],
      ['pending', 'Pending'],
      ['accepted', 'Meta Accepted'],
      ['delivered', 'Delivered'],
      ['read', 'Read'],
      ['failed', 'Failed'],
      ['skipped', 'Skipped']
    ];

    panel.innerHTML = `
      <h3>IMS Campaign Manager V2 - Campaign Controls & Live Progress</h3>

      <p id="ims-v2-status">Select campaign</p>
      <strong id="ims-v2-counts">0 / 0</strong>

      <div style="background:#dbe5df;height:12px;
        border-radius:8px;margin:12px 0;overflow:hidden">
        <div id="ims-v2-bar"
          style="background:#059669;width:0%;
          height:12px;transition:width .3s">
        </div>
      </div>

      <div style="display:grid;
        grid-template-columns:repeat(auto-fit,minmax(135px,1fr));
        gap:10px">

        ${cards.map(([key, label]) => `
          <div style="background:white;padding:14px;
            border:1px solid #d1d5db;border-radius:8px">

            <strong id="ims-v2-${key}"
              style="font-size:24px">0</strong>

            <div style="font-size:13px;margin-top:5px">
              ${label}
            </div>

          </div>
        `).join('')}

      </div>

      <p id="ims-v2-health"></p>

      <p id="ims-v2-exclusions"
         style="font-weight:600;color:#92400e">
      </p>
      
      <p id="ims-v2-heartbeat"></p>

      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="btn" type="button" id="ims-v2-start" disabled>Start</button>
        <button class="btn" type="button" id="ims-v2-pause" disabled>Pause</button>
        <button class="btn" type="button" id="ims-v2-resume" disabled>Resume</button>
        <button class="btn" type="button" id="ims-v2-stop" disabled>Stop</button>
        <button type="button" id="ims-v2-refresh">
          Refresh Status
        </button>
      </div>

      <p id="ims-v2-control-result" role="status" aria-live="polite"></p>
      <p id="ims-v2-notice" style="font-weight:600">
        Background sending: NOT ACTIVATED
      </p>

      <small>Status refresh every 15 seconds. Sending runs on the server, not in this browser.</small>
    `;

    toolbar.insertAdjacentElement('afterend', panel);

    $('ims-v2-refresh').addEventListener('click', refreshV2);
    for (const command of commands) $('ims-v2-' + command).addEventListener('click', () => control(command));
    campaign.addEventListener('change', () => { snapshot = null; updateControls(); refreshV2(); });

    setInterval(() => {
      if (!document.hidden) refreshV2();
    }, 15000);

    refreshV2();
    return true;
  }

  function boot() {
    if (init()) return;

    const timer = setInterval(() => {
      if (init()) clearInterval(timer);
    }, 500);

    setTimeout(() => clearInterval(timer), 30000);
  }

  if (document.readyState === 'loading') {
    document.addEventListener(
      'DOMContentLoaded',
      boot,
      { once: true }
    );
  } else {
    boot();
  }
})();
