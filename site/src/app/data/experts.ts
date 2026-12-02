import { EXPERTS, GENERAL_EXPERT, expertOf } from '../../docs/business/expert-data';
import { db } from './db';
import { uid } from './store';
import type { AgentTurn, CanvasChat, Chat, ExpertNote } from './types';

/*
  专家模式（飞书《KIVI PRD｜专家模式》）：每段对话（主站对话、画布里的一条 Agent 对话）记自己的专家。
  由新专家接手一条消息时，在对话里留一条记录：主站对话排进 items，画布对话记在 notes（按时间和 Agent 的回合排在一起）。
  专家的技能是后台配好的预置技能，用户不能增删。专家的数据在 docs/business/expert-data.ts（线上是管理后台配的）。
*/

/** 哪段对话：主站对话 / 画布里的 Agent 对话 */
export type ExpertTarget = { kind: 'chat' | 'canvas'; id: string };

function patch(t: ExpertTarget, fn: <T extends Chat | CanvasChat>(x: T) => T) {
  db.set((s) =>
    t.kind === 'chat'
      ? { ...s, chats: s.chats.map((c) => (c.id === t.id ? fn(c) : c)) }
      : { ...s, canvasChats: s.canvasChats.map((c) => (c.id === t.id ? fn(c) : c)) },
  );
}

/** 选择下一条消息的专家。草稿选择独立于正在回复的那一轮。 */
export function selectExpert(t: ExpertTarget, expert: string) {
  patch(t, (chat) => ({ ...chat, expert }));
}

function previousSender(chat: Chat | CanvasChat, allTurns: AgentTurn[]) {
  const turns = allTurns.filter((t) => t.chatId === chat.id);
  const last = turns[turns.length - 1];
  if (last?.expert !== undefined) return { expert: last.expert, joined: !!chat.expertJoined };

  // 旧版只记点选记录；只统计当时确实发过消息的专家，跳过输入框里来回切换但没发送的选择。
  let expert = GENERAL_EXPERT;
  let joined = false;
  if (last && chat.expertJoined) {
    const notes = 'items' in chat ? chat.items.flatMap((item) => item.kind === 'note' ? [item.note] : []) : chat.notes ?? [];
    let i = 0;
    for (const turn of turns) {
      while (i < notes.length && notes[i].createdAt <= turn.createdAt) {
        const note = notes[i++];
        const handler = EXPERTS.find((e) => note.text === `${e.name}加入对话` || note.text === `已切换为${e.name}`);
        if (handler) expert = handler.id;
      }
      if (expert !== GENERAL_EXPERT) joined = true;
    }
  }
  return { expert, joined };
}

/** 与已发送消息一起落库；选择器可能已经为下一条消息选了别的专家。 */
export function withSentExpert<T extends Chat | CanvasChat>(chat: T, expert: string, turns: AgentTurn[], now: number): T {
  const previous = previousSender(chat, turns);
  const next = { ...chat, expertJoined: previous.joined || expert !== GENERAL_EXPERT };
  if (expert === previous.expert) return next;

  const e = expertOf(expert);
  const text = previous.joined ? `已切换为${e.name}` : `${e.name}加入对话`;
  const note: ExpertNote = { id: uid('note'), text, avatar: e.avatar, createdAt: now };
  return 'items' in chat
    ? { ...next, items: [...chat.items, { kind: 'note', note }] }
    : { ...next, notes: [...(chat.notes ?? []), note] };
}

/** 切换器问过、选了「不换，继续」：这段对话里不再建议这位专家 */
export function declineExpert(t: ExpertTarget, expert: string) {
  patch(t, (x) => ({ ...x, expertDeclined: [...(x.expertDeclined ?? []).filter((id) => id !== expert), expert] }));
}
