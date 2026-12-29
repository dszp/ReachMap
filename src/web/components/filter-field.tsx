import { useId } from 'react';
import { NativeSelect, NativeSelectOption } from './ui/native-select.tsx';

/** One choice out of a few. An empty value stands for the usual one, which `usual` names. A long choice doesn't widen it. */
export function FilterField({ label, value, usual = 'All', width = 'basis-32', options, onChoose }: { label: string; value: string; usual?: string; /** The least width on a phone, as a class. */ width?: string; options: readonly { value: string; text: string }[]; onChoose: (value: string) => void }) {
  const id = useId();
  return (
    <div className={`min-w-0 flex-1 ${width} md:max-w-56 md:flex-none`}>
      <label htmlFor={id} className="mb-1 block text-sm font-medium">{label}</label>
      <NativeSelect id={id} className="w-full" value={value} onChange={(event) => onChoose(event.target.value)}>
        <NativeSelectOption value="">{usual}</NativeSelectOption>
        {options.map((option) => <NativeSelectOption key={option.value} value={option.value}>{option.text}</NativeSelectOption>)}
      </NativeSelect>
    </div>
  );
}

export const ArchivedToggle = ({ checked, onToggle }: { checked: boolean; onToggle: (checked: boolean) => void }) => (
  <label className="inline-flex min-h-11 items-center gap-2 pr-2 print:hidden">
    <input type="checkbox" className="size-5 accent-primary" checked={checked} onChange={(event) => onToggle(event.target.checked)} />
    Show archived
  </label>
);
