import { describe, expect, it } from 'vitest'
import FIXTURE_XML from '../../test/fixtures/android/uiautomator-fixture.xml?raw'
import { parseUiAutomatorXml, resolveAndroidGesture } from './android-uia'
import {
  buildAdbReverseArgs,
  buildAdbReverseRemoveArgs,
  buildRnComponentPath,
  enrichAndroidHitWithRn,
  enrichAndroidResolvedTargetWithRn,
  formatRnSource,
  matchRnNodeToAndroidElement,
  parseRnDevtoolsMessage,
  parseRnOperations,
  RN_DEVTOOLS_PORT,
  type RnDevtoolsTree,
} from './react-native-devtools'

describe('react-native-devtools', () => {
  it('builds adb reverse and remove commands on port 8097 by default', () => {
    expect(RN_DEVTOOLS_PORT).toBe(8097)
    expect(buildAdbReverseArgs('emulator-5554')).toEqual([
      '-s',
      'emulator-5554',
      'reverse',
      'tcp:8097',
      'tcp:8097',
    ])
    expect(buildAdbReverseRemoveArgs('RZ8M12345', 8098)).toEqual([
      '-s',
      'RZ8M12345',
      'reverse',
      '--remove',
      'tcp:8098',
    ])
  })

  it('formats source locations with normalized slashes', () => {
    expect(
      formatRnSource({ fileName: 'test\\fixtures\\android-rn\\App.tsx', lineNumber: 17 }),
    ).toBe('test/fixtures/android-rn/App.tsx:17')
    expect(formatRnSource({ fileName: 'App.tsx', lineNumber: 0 })).toBe('App.tsx')
    expect(formatRnSource(undefined)).toBeUndefined()
  })

  it('parses harness:rnTree and react-devtools-core inspectedElement messages', () => {
    expect(parseRnDevtoolsMessage('not-json')).toBeNull()
    expect(parseRnDevtoolsMessage(JSON.stringify({ event: 'noop' }))).toBeNull()

    const treeMsg = parseRnDevtoolsMessage(
      JSON.stringify({
        event: 'harness:rnTree',
        payload: {
          nodes: [
            { id: 1, parentId: null, displayName: 'App' },
            {
              id: 2,
              parentId: 1,
              displayName: 'Pressable',
              testID: 'submit_button',
              source: { fileName: 'App.tsx', lineNumber: 17 },
              bounds: { x: 96, y: 540, width: 888, height: 140 },
            },
          ],
        },
      }),
    )
    expect(treeMsg?.type).toBe('tree')
    if (treeMsg?.type === 'tree') {
      expect(buildRnComponentPath(treeMsg.nodes, 2)).toEqual(['App', 'Pressable'])
    }

    const inspectedMsg = parseRnDevtoolsMessage(
      JSON.stringify({
        event: 'inspectedElement',
        payload: {
          value: {
            id: 42,
            displayName: 'Pressable',
            owners: [{ displayName: 'Card' }, { displayName: 'App' }],
            props: { data: { testID: 'increment-button' } },
            source: { fileName: 'test/fixtures/android-rn/App.tsx', lineNumber: 17 },
          },
        },
      }),
    )
    expect(inspectedMsg).toEqual({
      type: 'inspected',
      node: {
        id: 42,
        parentId: null,
        displayName: 'Pressable',
        testId: 'increment-button',
        source: { fileName: 'test/fixtures/android-rn/App.tsx', lineNumber: 17 },
      },
      componentPath: ['App', 'Card', 'Pressable'],
    })
  })

  it('matches Android elements by testID/resource-id first, then smallest overlapping bounds', () => {
    const tree: RnDevtoolsTree = {
      updatedAt: 1,
      nodes: [
        { id: 1, parentId: null, displayName: 'App', bounds: { x: 0, y: 0, width: 1080, height: 2400 } },
        {
          id: 2,
          parentId: 1,
          displayName: 'Card',
          bounds: { x: 48, y: 320, width: 984, height: 440 },
          source: { fileName: 'App.tsx', lineNumber: 9 },
        },
        {
          id: 3,
          parentId: 2,
          displayName: 'Pressable',
          testId: 'submit_button',
          source: { fileName: 'App.tsx', lineNumber: 17 },
          bounds: { x: 96, y: 540, width: 888, height: 140 },
        },
      ],
    }

    const byId = matchRnNodeToAndroidElement(tree, {
      resourceId: 'com.harness.fixture:id/submit_button',
      className: 'android.widget.Button',
      text: 'Submit',
      rect: { x: 96, y: 540, width: 888, height: 140 },
      ancestorPath: [],
    })
    expect(byId).toEqual({
      componentPath: ['App', 'Card', 'Pressable'],
      componentName: 'Pressable',
      source: 'App.tsx:17',
      testId: 'submit_button',
      bounds: { x: 96, y: 540, width: 888, height: 140 },
    })

    const byBounds = matchRnNodeToAndroidElement(tree, {
      resourceId: '',
      className: 'android.view.ViewGroup',
      text: '',
      rect: { x: 48, y: 320, width: 984, height: 440 },
      ancestorPath: [],
    })
    expect(byBounds?.componentPath).toEqual(['App', 'Card'])
    expect(byBounds?.source).toBe('App.tsx:9')
  })

  it('enriches resolved Annotation target from a frozen uiautomator XML dump + gesture', () => {
    const uiaTree = parseUiAutomatorXml(FIXTURE_XML, 'emulator-5554')
    const resolved = resolveAndroidGesture(uiaTree, { type: 'click', point: { x: 540, y: 600 } })
    const rnTree: RnDevtoolsTree = {
      updatedAt: 1,
      nodes: [
        { id: 1, parentId: null, displayName: 'App' },
        {
          id: 2,
          parentId: 1,
          displayName: 'Pressable',
          testId: 'submit_button',
          source: { fileName: 'test/fixtures/android-rn/App.tsx', lineNumber: 17 },
        },
      ],
    }

    const enriched = enrichAndroidResolvedTargetWithRn(resolved, rnTree)
    expect(enriched.kind).toBe('element')
    expect(enriched.selector).toBe('#submit_button')
    expect(enriched.reactPath).toEqual(['App', 'Pressable'])
    expect(enriched.source).toBe('test/fixtures/android-rn/App.tsx:17')

    const hit = enrichAndroidHitWithRn(
      {
        selector: '#submit_button',
        outerHtml: '<Button />',
        normalizedRect: { x: 0.1, y: 0.2, width: 0.8, height: 0.1 },
        element: enriched.element!,
        ancestors: [
          {
            selector: '#card',
            outerHtml: '<ViewGroup />',
            normalizedRect: { x: 0, y: 0, width: 1, height: 1 },
          },
          {
            selector: '#submit_button',
            outerHtml: '<Button />',
            normalizedRect: { x: 0.1, y: 0.2, width: 0.8, height: 0.1 },
          },
        ],
      },
      {
        componentPath: ['App', 'Pressable'],
        componentName: 'Pressable',
        source: 'test/fixtures/android-rn/App.tsx:17',
      },
    )
    expect(hit.reactPath).toEqual(['App', 'Pressable'])
    expect(hit.source).toBe('test/fixtures/android-rn/App.tsx:17')
    expect(hit.ancestors?.[1]?.reactPath).toEqual(['App', 'Pressable'])
    expect(hit.ancestors?.[1]?.source).toBe('test/fixtures/android-rn/App.tsx:17')
  })

  it('parses react-devtools-core operations arrays into added and removed nodes', () => {
    const encode = (s: string) => [s.length, ...[...s].map((ch) => ch.codePointAt(0)!)]
    const appStr = encode('App')
    const btnStr = encode('Pressable')
    const table = [...appStr, ...btnStr]
    const ops = [
      1, // rendererId
      1, // rootId
      table.length,
      ...table,
      // ADD root (id=1, type=11, 4 flags)
      1, 1, 11, 1, 0, 1, 0,
      // ADD App (id=2, type=5 function, parent=1, owner=0, nameIdx=1, keyIdx=0)
      1, 2, 5, 1, 0, 1, 0,
      // ADD Pressable (id=3, type=5, parent=2, owner=2, nameIdx=2, keyIdx=0)
      1, 3, 5, 2, 2, 2, 0,
      // REMOVE count=1 id=99
      2, 1, 99,
    ]

    const parsed = parseRnOperations(ops)
    expect(parsed).toEqual({
      rendererId: 1,
      added: [
        { id: 2, parentId: 1, rendererId: 1, displayName: 'App', key: null },
        { id: 3, parentId: 2, rendererId: 1, displayName: 'Pressable', key: null },
      ],
      removedIds: [99],
    })
  })
})
