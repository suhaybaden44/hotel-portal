const crypto = require('node:crypto');

/**
 * PMS / Main Hotel Management System Integration Bridge.
 * Emits signed webhook events when configured and exposes standardized JSON payloads
 * so this module can remain independent while plugging into any hotel PMS/POS.
 */
class PmsBridge {
  constructor(getSettings) {
    this.getSettings = getSettings;
    this.recentDeliveries = [];
  }

  async emit(eventName, payload) {
    const settings = this.getSettings();
    const webhookUrl = settings?.integration_webhook_url;
    if (!webhookUrl) {
      return { delivered: false, reason: 'no_webhook_configured' };
    }

    const body = JSON.stringify({
      event: eventName,
      timestamp: new Date().toISOString(),
      hotel: settings.hotel_name,
      data: payload
    });

    const headers = {
      'Content-Type': 'application/json',
      'X-Hotel-Module': 'qr-wifi-portal'
    };
    if (settings.integration_api_key) {
      headers['X-Portal-Signature'] = crypto
        .createHmac('sha256', settings.integration_api_key)
        .update(body)
        .digest('hex');
    }

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3000);
      const res = await fetch(webhookUrl, {
        method: 'POST',
        headers,
        body,
        signal: controller.signal
      });
      clearTimeout(timer);
      const entry = { event: eventName, status: res.status, ok: res.ok, at: new Date().toISOString() };
      this.recentDeliveries = [entry, ...this.recentDeliveries].slice(0, 20);
      return { delivered: res.ok, status: res.status };
    } catch (err) {
      const entry = { event: eventName, ok: false, error: err.message, at: new Date().toISOString() };
      this.recentDeliveries = [entry, ...this.recentDeliveries].slice(0, 20);
      return { delivered: false, error: err.message };
    }
  }
}

module.exports = { PmsBridge };
