interface Props {
  value: string // YYYY-MM
  onChange: (v: string) => void
  label?: string
}

export default function MonthPicker({ value, onChange, label = '처방월' }: Props) {
  return (
    <label className="row">
      {label}
      <input type="month" value={value} onChange={(e) => onChange(e.target.value)} />
    </label>
  )
}
