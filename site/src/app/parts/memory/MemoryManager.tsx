import { useState } from 'react';
import { Button, IconButton } from '@kivi';
import { MemoryModal } from './MemoryModal';
import './memory.css';

/**
 * Agent 记忆管理：输入框工具条里的入口 + 记忆管理弹窗。
 * 入口两种，由用的地方定：画布 Agent 输入框是脑图标（悬停说「管理记忆」），主站工具条是「记忆」带字（Button · 工具条，12-02 用户定）
 */
export function MemoryManager({ labeled }: { labeled?: boolean }) {
  const [open, setOpen] = useState(false);
  // 每次打开加 1，弹窗重新挂载，重新读最新记忆（照线上）
  const [session, setSession] = useState(0);
  const openModal = () => {
    setSession((n) => n + 1);
    setOpen(true);
  };
  return (
    <>
      {labeled ? (
        <Button variant="toolbar" leftIcon="Brain" onClick={openModal}>
          记忆
        </Button>
      ) : (
        <IconButton icon="Brain" label="管理记忆" variant="ghost" onClick={openModal} />
      )}
      {session > 0 && <MemoryModal key={session} open={open} onClose={() => setOpen(false)} />}
    </>
  );
}
