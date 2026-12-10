import { DateTimePickerAndroid } from '@react-native-community/datetimepicker'
import { todayLocal } from './format'

/** Abre o seletor de data do Android; devolve AAAA-MM-DD (não deixa passar de hoje). */
export function pickDate(current: string, onPick: (date: string) => void) {
  DateTimePickerAndroid.open({
    value: new Date(`${current}T12:00:00`),
    maximumDate: new Date(),
    mode: 'date',
    onChange: (event, picked) => {
      if (event.type !== 'set' || !picked) return
      const d = `${picked.getFullYear()}-${String(picked.getMonth() + 1).padStart(2, '0')}-${String(picked.getDate()).padStart(2, '0')}`
      onPick(d > todayLocal() ? todayLocal() : d)
    },
  })
}
