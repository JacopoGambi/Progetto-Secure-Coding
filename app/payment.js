const config = require('./lib/config');

// URL e API key arrivano solo dalla configurazione validata: nessun fallback
// hardcoded (V-09).
const { apiUrl: API_URL, apiKey: API_KEY } = config.payment;

async function charge({ amount, orderId, email }) {
  const response = await fetch(`${API_URL}/charges`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${API_KEY}`
    },
    body: JSON.stringify({
      amount,
      currency: 'EUR',
      orderId,
      customerEmail: email
    })
  });

  const result = await response.json();

  if (!response.ok || !result.success) {
    throw new Error(result.error || 'Pagamento non riuscito');
  }

  return result;
}

module.exports = { charge };
