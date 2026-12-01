import { colors, radius, sizes } from '@/theme';

describe('design tokens match Figma', () => {
  it('uses the LifeSaver colour variables', () => {
    expect(colors.navy).toBe('#102A43');
    expect(colors.primary).toBe('#2563EB');
    expect(colors.emergency).toBe('#E53935');
    expect(colors.text).toBe('#172B4D');
    expect(colors.lightBlue).toBe('#EAF3FF');
    expect(colors.background).toBe('#F6F8FC');
    expect(colors.surface).toBe('#FFFFFF');
  });

  it('uses the Figma component dimensions', () => {
    expect(sizes.buttonHeight).toBe(52);
    expect(sizes.inputHeight).toBe(50);
    expect(sizes.otpBoxHeight).toBe(58);
    expect(sizes.tabBarHeight).toBe(72);
    expect(radius.button).toBe(14);
    expect(radius.otpBox).toBe(12);
    expect(radius.sosCard).toBe(20);
  });
});
