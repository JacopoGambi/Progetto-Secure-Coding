const API_URL = process.env.PAYMENT_API_URL ||
  'http://localhost:3000/mock-payments';

const API_KEY = process.env.PAYMENT_API_KEY ||
  'shoplab-development-key';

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
