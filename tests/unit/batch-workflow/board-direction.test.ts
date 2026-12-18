import { expect, it } from 'vitest'
import { boardWarnings, readChecks, readDirections, readFixes, readyEdits, patchedShots } from '@/lib/batch-workflow/board-direction'

const shots=[{shotIndex:1,videoPrompt:'走到门边，右手持杯，轻声说“请进房间”，镜尾背对窗户。',durationSec:8},{shotIndex:2,videoPrompt:'左手把杯放回桌面，朝门外望去。',durationSec:5}] as any
const item={stageOutputs:{storyboard:{shots}}} as any
it('finds adjacent hand differences and respects explicit handovers',()=>{
  expect(boardWarnings(shots).join()).toContain('「杯」')
  expect(boardWarnings([shots[0],{...shots[1],videoPrompt:'换手后，'+shots[1].videoPrompt}])).toEqual([])
})
it('requires evidence in the matching segment and ordered ranges',()=>{
  const ranges=[{start:3,end:4,units:[{visualAction:'He opens the door'}]}]
  const row={start:3,end:4,opening:'Hallway',closing:'Bedroom',design:'close up',quote:'opens the door'}
  expect(readDirections({plan:[row]},ranges)).toEqual([row])
  for (const bad of [{start:1},{quote:'another room'},{design:''}]) expect(()=>readDirections({plan:[{...row,...bad}]},ranges)).toThrow()
})
it('does not accept missing, duplicated or mislocated evidence or an unresolved neighbor',()=>{
  const c={shot:1,result:'pass',opening:'走到门边',closing:'背对窗户',finding:'站位与前镜关系明确'}
  expect(readChecks({checks:[c]},shots).map(x=>x.result)).toEqual(['pass','unknown'])
  expect(readChecks({checks:[c,c]},shots)[0].result).toBe('unknown')
  expect(readChecks({checks:[{...c,opening:'背对窗户'}]},shots)[0].result).toBe('unknown')
  expect(readyEdits({edits:[{shot:1}],checks:[c],verified:readChecks({checks:[c]},shots)} as any)).toBe(false)
})
it('guards dialogue, prices, bindings and unselected shots while leaving the original intact',()=>{
  const safe={shot:1,before:'右手持杯',after:'左手持杯'}
  for (const bad of [{shot:2},{before:'请进房间'},{after:'价格九块'},{after:'@花瓶'},{after:'字幕出现'}]) expect(()=>readFixes({edits:[{...safe,...bad}]},item,[1])).toThrow()
  const next=patchedShots(shots,readFixes({edits:[safe]},item,[1]))
  expect(next[1]).toBe(shots[1]);expect(next[0].videoPrompt).toContain('左手持杯');expect(shots[0].videoPrompt).toContain('右手持杯')
})
