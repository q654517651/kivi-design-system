import { useEffect, useState } from 'react';
import { NumberInput, TabItem, Tabs } from '@kivi';
import { usd } from '../../data/kiwi';
import { FilterSelect } from './FilterSelect';

/*
  额度数量：快捷选项 + 自定义（11-27 用户定，比如 3000 / 5000 / 7000 / 自定义）。
  选快捷项直接就是那个数；选「自定义」下面出数字输入框。初始周上限、调整周上限、加额度都用它。
  临时额度（11-30 用户定）：下拉选 3,000 / 5,000 / 7,000 / 10,000，不能自定义，每项标约合多少美元（custom={false}）。
*/

export const AMOUNT_PRESETS = [3000, 5000, 7000];
/** 临时额度的选项（11-30 用户定，多一个 1 万） */
export const TEMP_PRESETS = [3000, 5000, 7000, 10000];
const CUSTOM = 'custom';

export function AmountPicker({
  value,
  onChange,
  presets = AMOUNT_PRESETS,
  placeholder = '正整数',
  custom: allowCustom = true,
}: {
  value: string;
  onChange: (value: string) => void;
  presets?: number[];
  placeholder?: string;
  /** 能不能自定义：false 就是一个下拉，只能在 presets 里选，每项标「≈ $xx」 */
  custom?: boolean;
}) {
  const isPreset = presets.some((p) => String(p) === value);
  // 打开时值不是快捷项（比如原来的周上限是 2000），直接停在自定义
  const [custom, setCustom] = useState(allowCustom && !isPreset && value !== '');
  useEffect(() => {
    if (allowCustom && value !== '' && !isPreset) setCustom(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  const tab = custom ? CUSTOM : isPreset ? value : '';
  if (!allowCustom) {
    return (
      <FilterSelect
        label="选择数量"
        value={value}
        options={presets.map((p) => ({ value: String(p), label: `${p.toLocaleString()} ≈ ${usd(p)}` }))}
        onChange={onChange}
      />
    );
  }
  return (
    <>
      <Tabs
        variant="segment"
        value={tab}
        onChange={(v) => {
          if (v === CUSTOM) {
            setCustom(true);
            onChange('');
          } else {
            setCustom(false);
            onChange(v);
          }
        }}
      >
        {presets.map((p) => (
          <TabItem key={p} value={String(p)}>
            {p.toLocaleString()}
          </TabItem>
        ))}
        {allowCustom && <TabItem value={CUSTOM}>自定义</TabItem>}
      </Tabs>
      {custom && <NumberInput value={value} onChange={onChange} min={0} precision={0} unit="猕猴桃" placeholder={placeholder} autoFocus />}
    </>
  );
}
