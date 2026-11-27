import { auth } from '@/lib/firebase';

export async function getSpendingInsights(expenses: any[]): Promise<string[]> {
  if (!Array.isArray(expenses) || expenses.length === 0) {
    return [];
  }

  const currentUser = auth.currentUser;
  const idToken = currentUser ? await currentUser.getIdToken() : '';

  const response = await fetch('/api/gemini/insights', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
    },
    body: JSON.stringify({ expenses }),
  });

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.error || `Failed to generate insights (HTTP ${response.status})`);
  }

  const data = await response.json();
  if (!Array.isArray(data.insights)) {
    throw new Error('Unexpected response format from insights service.');
  }

  return data.insights;
}
