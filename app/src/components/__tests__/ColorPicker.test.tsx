// B-12: Farbauswahl liest deutsche Farbnamen vor (keine Hex-Codes), Rolle radio mit selected
import { fireEvent, render, screen } from '@testing-library/react-native';
import { VEHICLE_COLORS } from '@/lib/theme';
import { ColorPicker, VEHICLE_COLOR_NAME } from '../ColorPicker';

test('jede Fahrzeugfarbe hat einen eindeutigen deutschen Namen', () => {
  const names = VEHICLE_COLORS.map((c) => VEHICLE_COLOR_NAME[c]);
  for (const name of names) expect(name).toMatch(/^[A-ZÄÖÜ][a-zäöüß]+$/);
  expect(new Set(names).size).toBe(VEHICLE_COLORS.length);
});

test('Screenreader: „Farbe Blau“ statt Hex-Code, Rolle radio, ausgewählt über selected', async () => {
  const onChange = jest.fn();
  await render(<ColorPicker value="#dc2626" onChange={onChange} />);
  const radios = screen.getAllByRole('radio');
  expect(radios).toHaveLength(VEHICLE_COLORS.length);
  for (const radio of radios) expect(radio.props.accessibilityLabel).not.toMatch(/#/);

  const red = screen.getByLabelText('Farbe Rot');
  expect(red.props.accessibilityState).toEqual({ selected: true });
  expect(screen.getByLabelText('Farbe Blau').props.accessibilityState).toEqual({ selected: false });

  await fireEvent.press(screen.getByLabelText('Farbe Grün'));
  expect(onChange).toHaveBeenCalledWith('#16A34A');
});
