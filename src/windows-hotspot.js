const { execFile } = require('node:child_process');
const os = require('node:os');
const { getLocalLanAddresses } = require('./hotspot-gateway');

function runPowerShell(script, timeoutMs = 6000) {
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { timeout: timeoutMs },
      (err, stdout, stderr) => {
        resolve({
          ok: !err,
          stdout: String(stdout || '').trim(),
          stderr: String(stderr || '').trim()
        });
      }
    );
  });
}

function buildWifiQrPayload({ ssid, password = '' }) {
  const escQr = (val) => String(val || '').replace(/([\\;,:"])/g, '\\$1');
  const cleanSsid = escQr(ssid);
  if (!password) {
    return `WIFI:T:nopass;S:${cleanSsid};;`;
  }
  return `WIFI:T:WPA;S:${cleanSsid};P:${escQr(password)};;`;
}

async function getWindowsHotspotStatus() {
  const lanAddresses = getLocalLanAddresses();
  const hasHotspotSubnet = lanAddresses.some((a) => a.address.startsWith('192.168.137.'));

  const ps = `
$ErrorActionPreference = 'Stop'
try {
  [Windows.Networking.Connectivity.NetworkInformation, Windows.Networking.Connectivity, ContentType=WindowsRuntime] | Out-Null
  [Windows.Networking.NetworkOperators.NetworkOperatorTetheringManager, Windows.Networking.NetworkOperators, ContentType=WindowsRuntime] | Out-Null
  $profile = [Windows.Networking.Connectivity.NetworkInformation]::GetInternetConnectionProfile()
  if (-not $profile) {
    @{ available = $false; state = 'no_internet_profile'; reason = 'No active internet connection profile.' } | ConvertTo-Json -Compress
    exit 0
  }
  $cap = [Windows.Networking.NetworkOperators.NetworkOperatorTetheringManager]::GetTetheringCapabilityFromConnectionProfile($profile)
  $mgr = [Windows.Networking.NetworkOperators.NetworkOperatorTetheringManager]::CreateFromConnectionProfile($profile)
  $cfg = $mgr.GetCurrentAccessPointConfiguration()
  @{
    available = ($cap -eq 'Enabled')
    capability = "$cap"
    state = "$($mgr.TetheringOperationalState)"
    ssid = "$($cfg.Ssid)"
    passphrase = "$($cfg.Passphrase)"
    profile = "$($profile.ProfileName)"
  } | ConvertTo-Json -Compress
} catch {
  @{ available = $false; state = 'unavailable'; reason = $_.Exception.Message } | ConvertTo-Json -Compress
}
`;

  if (os.platform() !== 'win32') {
    return {
      platform: os.platform(),
      available: false,
      state: 'non_windows',
      hasHotspotSubnet,
      lanAddresses,
      reason: 'Windows Mobile Hotspot API is only available on Windows hosts.'
    };
  }

  const res = await runPowerShell(ps);
  let parsed = { available: false, state: 'unavailable', reason: res.stderr || 'Could not query Windows Mobile Hotspot.' };
  try {
    if (res.stdout) parsed = JSON.parse(res.stdout);
  } catch {
    // keep fallback
  }

  return {
    platform: 'win32',
    ...parsed,
    hasHotspotSubnet,
    lanAddresses
  };
}

async function setWindowsHotspotEnabled(enable, { ssid, password } = {}) {
  if (os.platform() !== 'win32') {
    return { ok: false, error: 'Not running on Windows.' };
  }

  const safeSsid = String(ssid || '').replace(/'/g, "''");
  const safePass = String(password || '').replace(/'/g, "''");

  const ps = `
$ErrorActionPreference = 'Stop'
[Windows.Networking.Connectivity.NetworkInformation, Windows.Networking.Connectivity, ContentType=WindowsRuntime] | Out-Null
[Windows.Networking.NetworkOperators.NetworkOperatorTetheringManager, Windows.Networking.NetworkOperators, ContentType=WindowsRuntime] | Out-Null
$profile = [Windows.Networking.Connectivity.NetworkInformation]::GetInternetConnectionProfile()
if (-not $profile) { throw 'No active network profile found.' }
$mgr = [Windows.Networking.NetworkOperators.NetworkOperatorTetheringManager]::CreateFromConnectionProfile($profile)
if ('${safeSsid}' -ne '') {
  $cfg = $mgr.GetCurrentAccessPointConfiguration()
  $cfg.Ssid = '${safeSsid}'
  if ('${safePass}'.Length -ge 8) { $cfg.Passphrase = '${safePass}' }
  $opCfg = $mgr.ConfigureAccessPointAsync($cfg)
  while ($opCfg.Status -eq 'Started') { Start-Sleep -Milliseconds 100 }
}
$op = ${enable ? '$mgr.StartTetheringAsync()' : '$mgr.StopTetheringAsync()'}
while ($op.Status -eq 'Started') { Start-Sleep -Milliseconds 150 }
$res = $op.GetResults()
@{ status = "$($res.Status)"; state = "$($mgr.TetheringOperationalState)" } | ConvertTo-Json -Compress
`;

  const res = await runPowerShell(ps, 12000);
  if (!res.ok) {
    return { ok: false, error: res.stderr || 'Windows Mobile Hotspot could not be toggled (check Wi-Fi adapter / permissions).' };
  }
  try {
    const out = JSON.parse(res.stdout);
    return { ok: out.status === 'Success', ...out };
  } catch {
    return { ok: false, error: res.stdout || res.stderr || 'Unknown hotspot response' };
  }
}

module.exports = {
  buildWifiQrPayload,
  getWindowsHotspotStatus,
  setWindowsHotspotEnabled
};
