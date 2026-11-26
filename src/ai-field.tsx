import { AiButton, Field } from './components'

export function AiField({
  label,
  hint,
  required,
  value,
  onChange,
  onGenerate,
  onPolish,
  onError,
  multiline = false,
  rows = 3,
  placeholder,
  autoFocus = false,
  ratioKey,
}: {
  label: string
  hint?: string
  required?: boolean
  value: string
  onChange: (v: string) => void
  onGenerate: () => Promise<string>
  onPolish?: () => Promise<string>
  onError?: (e: Error) => void
  multiline?: boolean
  rows?: number
  placeholder?: string
  autoFocus?: boolean
  /** 每个字段独立的 AI 参考比例；不传则本实例独立（刷新后回默认）。 */
  ratioKey?: string
}) {
  return (
    <Field
      label={label}
      hint={hint}
      required={required}
      action={
        <AiButton
          ratioKey={ratioKey}
          onGenerate={async () => {
            try {
              const v = await onGenerate()
              if (v) onChange(v)
            } catch (e) {
              onError?.(e as Error)
            }
          }}
          onPolish={
            onPolish
              ? async () => {
                  try {
                    const v = await onPolish()
                    if (v) onChange(v)
                  } catch (e) {
                    onError?.(e as Error)
                  }
                }
              : undefined
          }
          polishDisabled={!value.trim()}
        />
      }
    >
      {multiline ? (
        <textarea
          className="input textarea"
          rows={rows}
          value={value}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
        />
      ) : (
        <input
          className="input"
          value={value}
          placeholder={placeholder}
          autoFocus={autoFocus}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </Field>
  )
}
