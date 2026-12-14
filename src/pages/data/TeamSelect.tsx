import { Button, Picker } from '@tarojs/components'
import { translate as t } from '../../i18n'

interface TeamSelectProps {
  label: string
  value: string
  options: { number: string; title: string }[]
  onChange: (team: string) => void
}

export default function TeamSelect({ label, value, options, onChange }: TeamSelectProps) {
  const choices = [{ number: '', title: label }, ...options]
  const selectedIndex = Math.max(0, choices.findIndex((choice) => choice.number === value))

  if (process.env.TARO_ENV === 'h5') {
    return (
      <select className='browser-control team-select' aria-label={label} value={choices[selectedIndex].number}
        onChange={(event) => onChange(event.currentTarget.value)}>
        {choices.map((choice) => <option key={choice.number} value={choice.number}>{choice.title}</option>)}
      </select>
    )
  }

  return (
    <Picker mode='selector' range={choices.map((choice) => choice.title)} value={selectedIndex}
      textProps={{ okText: t('Confirm'), cancelText: t('Cancel') }}
      onChange={({ detail }) => onChange(choices[Number(detail.value)].number)}>
      <Button className='browser-control team-select'>{choices[selectedIndex].title}</Button>
    </Picker>
  )
}
