// @updated 2026-12-18
import crypto from 'node:crypto';

const MAX_SESSIONS = 60;
const sessions = new Map();

export function createOrGetSession({ sessionId, originalText, sourceApp = '' }) {
  if (sessionId && sessions.has(sessionId)) {
    return sessions.get(sessionId);
  }
  const id = sessionId || crypto.randomUUID();
  const session = {
    id,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    sourceApp,
    originalText,
    currentText: originalText,
    turns: [],
  };
  sessions.set(id, session);
  if (sessions.size > MAX_SESSIONS) {
    const oldestKey = sessions.keys().next().value;
    sessions.delete(oldestKey);
  }
  return session;
}

export function appendTurn(sessionId, { instruction, inputText, outputText, provider }) {
  const session = sessions.get(sessionId);
  if (!session) return null;
  session.turns.push({
    index: session.turns.length + 1,
    instruction,
    inputText,
    outputText,
    provider,
    timestamp: Date.now(),
  });
  session.currentText = outputText;
  session.updatedAt = Date.now();
  return session;
}

export function getSession(sessionId) {
  return sessions.get(sessionId) || null;
}

export function listSessions() {
  return Array.from(sessions.values())
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map((s) => ({
      id: s.id,
      sourceApp: s.sourceApp,
      turnCount: s.turns.length,
      preview: s.originalText.slice(0, 60),
      updatedAt: s.updatedAt,
    }));
}
