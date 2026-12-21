export function syntheticEvent(id = 'synthetic', name = 'Synthetisches Ereignis') {
  return {
    id, name, kind: 'all-day', date: '2099-06-15',
    time: '', timeZone: '', disambiguation: '', refDate: '', desc: '', units: ['days'], img: null
  };
}
