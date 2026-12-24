import { act, Activity, type ReactNode } from 'react';
import type { LayoutChangeEvent } from 'react-native';

import { DndProvider } from '../../src/components/DndProvider';
import { SortableList } from '../../src/components/SortableList';
import type { LayoutState } from '../../src/contracts';
import type { UiZoneRegistration } from '../../src/runtime/dndRuntime';
import { createFabricTestRoot } from '../helpers/fabricTestRoot';

type ScrollProps = {
  children?: ReactNode;
  onLayout(event: LayoutChangeEvent): void;
  onScroll(event: { contentOffset: { x: number; y: number } }): void;
};
type Shared = { get(): unknown; set(value: unknown): void };

const mockShared: Shared[] = [];
let mockScrollView: ScrollProps;
const mockChildren = ({ children }: { children?: ReactNode }) =>
  children ?? null;
const mockMutable = (initial: unknown): Shared => {
  let value = initial;
  return {
    get: () => value,
    set: next => {
      value = typeof next === 'function' ? next(value) : next;
    },
  };
};

// Actual React effects, so Activity really cleans up and re-runs them; only
// native boundaries are replaced.
jest.mock('react-native', () => ({
  PixelRatio: { get: () => 1 },
  StyleSheet: { create: (styles: unknown) => styles },
  View: (props: { children?: ReactNode }) => mockChildren(props),
}));
jest.mock('react-native-reanimated', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  return {
    __esModule: true,
    default: {
      View: (props: { children?: ReactNode }) => mockChildren(props),
      ScrollView: (props: ScrollProps) => {
        mockScrollView = props;
        return mockChildren(props);
      },
    },
    makeMutable: (initial: unknown) => mockMutable(initial),
    startMapper: () => 1,
    stopMapper: () => {},
    useSharedValue: (initial: unknown) =>
      React.useState(() => {
        const shared = mockMutable(initial);
        mockShared.push(shared);
        return shared;
      })[0],
    useDerivedValue: (read: () => unknown) => {
      const derived = React.useRef({ get: read }).current;
      derived.get = read;
      return derived;
    },
    useAnimatedRef: () => React.useRef(null),
    useAnimatedStyle: () => ({}),
    useAnimatedScrollHandler: (handlers: { onScroll: unknown }) =>
      handlers.onScroll,
    useFrameCallback: () => ({ setActive() {} }),
    cancelAnimation: () => {},
    measure: () => null,
    scrollTo: () => {},
    withTiming: (value: unknown) => value,
  };
});
jest.mock('react-native-worklets', () => {
  const run = (task: (...args: unknown[]) => unknown, ...args: unknown[]) =>
    task(...args);
  return { runOnUISync: run, scheduleOnUI: run, scheduleOnRN: run };
});
jest.mock('react-native-gesture-handler', () => ({}));
jest.mock('../../src/gesture/DndGestureHost', () => ({
  ...jest.requireActual<typeof import('../../src/gesture/DndGestureHost')>(
    '../../src/gesture/DndGestureHost',
  ),
  DndGestureHost: (props: { children: ReactNode }) => mockChildren(props),
}));

function publishedOffset(): number | undefined {
  for (const shared of mockShared) {
    const value = shared.get();
    const zone = Array.isArray(value)
      ? (value[0] as UiZoneRegistration | undefined)
      : undefined;
    if (zone?.kind === 'list') return zone.offset.get();
  }
  return undefined;
}

it('keeps the native scroll offset when Activity hides and shows the list', async () => {
  const itemIds = Array.from({ length: 40 }, (_, index) => `item-${index}`);
  const value: LayoutState<string> = {
    revision: 0,
    items: itemIds.map(id => ({ id, data: id })),
    zones: [{ id: 'list', kind: 'list', orientation: 'vertical', itemIds }],
  };
  const onChange = jest.fn();
  const renderItem = () => null;
  const tree = (mode: 'visible' | 'hidden') => (
    <Activity mode={mode}>
      <DndProvider value={value} onChange={onChange}>
        <SortableList zoneId="list" itemSize={50} renderItem={renderItem} />
      </DndProvider>
    </Activity>
  );
  const root = createFabricTestRoot();
  try {
    await root.render(tree('visible'));
    await act(() => {
      mockScrollView.onLayout({
        nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 600 } },
      } as LayoutChangeEvent);
    });
    await act(() => {
      mockScrollView.onScroll({ contentOffset: { x: 0, y: 500 } });
    });
    expect(publishedOffset()).toBe(500);

    await root.render(tree('hidden'));
    expect(publishedOffset()).toBeUndefined();
    await root.render(tree('visible'));
    expect(publishedOffset()).toBe(500);
  } finally {
    await root.unmount();
  }
});
