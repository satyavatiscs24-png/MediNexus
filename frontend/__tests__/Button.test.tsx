import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { Button } from '@/components/ui/Button';

describe('Button', () => {
  it('calls onPress when enabled', () => {
    const onPress = jest.fn();
    render(<Button title="Verify OTP" onPress={onPress} />);
    fireEvent.press(screen.getByText('Verify OTP'));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('does not call onPress when disabled', () => {
    const onPress = jest.fn();
    render(<Button title="Create Account" disabled onPress={onPress} />);
    fireEvent.press(screen.getByText('Create Account'));
    expect(onPress).not.toHaveBeenCalled();
  });

  it('blocks repeat taps while loading', () => {
    const onPress = jest.fn();
    render(<Button title="Submitting request..." loading onPress={onPress} />);
    fireEvent.press(screen.getByText('Submitting request...'));
    expect(onPress).not.toHaveBeenCalled();
  });
});
