import React from 'react';
import { Linking } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import DriverSupportScreen, { SUPPORT_FAQS, formatDeviceClock } from '../app/support';
import { DRIVER_ROUTES } from '../navigation/routes';

const mockPush = jest.fn();

jest.mock('expo-router', () => ({
  useRouter: () => ({
    push: mockPush,
    replace: jest.fn(),
    back: jest.fn(),
    canGoBack: () => true,
  }),
}));

jest.mock('lucide-react-native', () => {
  const ReactLib = require('react');
  const { Text } = require('react-native');
  const Icon = (name: string) => {
    const MockIcon = () => ReactLib.createElement(Text, null, name);
    MockIcon.displayName = `Mock${name}`;
    return MockIcon;
  };
  return {
    ArrowLeft: Icon('ArrowLeft'),
    Bell: Icon('Bell'),
    ChevronDown: Icon('ChevronDown'),
    ChevronUp: Icon('ChevronUp'),
    Clock: Icon('Clock'),
    HelpCircle: Icon('HelpCircle'),
    PhoneCall: Icon('PhoneCall'),
    Radio: Icon('Radio'),
    Wrench: Icon('Wrench'),
  };
});

describe('DriverSupportScreen (app/support.tsx)', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-12-03T04:45:00Z'));
    mockPush.mockClear();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  test('renders dynamic device clock, helplines 108/112, missing dispatch notice, Demo GPS disclaimer, FAQs, and issue link', () => {
    const openUrlSpy = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);

    const { getByTestId, getByText, queryByText } = render(<DriverSupportScreen />);

    // 1. Dynamic device clock updates over time
    const expectedT0 = `Device Time: ${formatDeviceClock(new Date('2026-12-03T04:45:00Z'))}`;
    expect(getByTestId('device-clock-text').props.children.join('')).toBe(expectedT0);

    act(() => {
      jest.advanceTimersByTime(5000);
    });
    const expectedT5 = `Device Time: ${formatDeviceClock(new Date('2026-12-03T04:45:05Z'))}`;
    expect(getByTestId('device-clock-text').props.children.join('')).toBe(expectedT5);

    // 2. India helplines launch exact dialer URIs
    fireEvent.press(getByText('108 – Ambulance'));
    expect(openUrlSpy).toHaveBeenCalledWith('tel:108');

    fireEvent.press(getByText('112 – Emergency'));
    expect(openUrlSpy).toHaveBeenCalledWith('tel:112');

    // 3. Honest missing dispatch number message without inventing numbers
    expect(getByTestId('dispatch-missing-notice')).toBeTruthy();

    // 4 & 5. Explicit Demo GPS disclaimer & all 5 interactive FAQ accordions
    expect(getByText(/strictly for testing and demonstrations, not for real emergency dispatch/i)).toBeTruthy();
    expect(SUPPORT_FAQS).toHaveLength(5);

    expect(getByText(SUPPORT_FAQS[0].a)).toBeTruthy();
    expect(queryByText(SUPPORT_FAQS[4].a)).toBeNull();

    fireEvent.press(getByText(SUPPORT_FAQS[4].q));
    expect(getByText(SUPPORT_FAQS[4].a)).toBeTruthy();
    expect(queryByText(SUPPORT_FAQS[0].a)).toBeNull();

    // 6. Report a Vehicle Issue navigates to vehicle issue screen
    fireEvent.press(getByText('Report a Vehicle Issue'));
    expect(mockPush).toHaveBeenCalledWith(DRIVER_ROUTES.vehicleReportIssue);
  });
});
