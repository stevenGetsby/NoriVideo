import { it, expect } from 'vitest'
import { parseReview, reviewKey } from '@/lib/batch-workflow/rewrite-review'
import { continuityWarnings, outlineWarnings } from '@/lib/batch-workflow/rewrite-continuity'
import type { RewrittenScriptArtifact } from '@/lib/batch-workflow/types'

const source = '这款清香蒸炒酱。拿着清香蒸炒酱，手拿清香蒸炒酱，点小黄车下单。'
const before = '她手拿一袋清香蒸炒酱面向镜头，父亲又递过一袋。'
const after = '她手拿一袋清香蒸炒酱面向镜头，父亲把纸箱挪到桌边。'
const script = { title:'晚饭', scenes: [{ sceneIndex: 1, dialogue:'妈妈，回家了。', visualAction: before, durationSec: 12 }] } as RewrittenScriptArtifact
const checks = [{ rule:'跨场道具与动作', result:'issue', scenes:[1], evidence:'已经持袋又递一袋，交接不清楚' }]
const parse = (text:string) => parseReview(JSON.stringify({checks,edits:[{scene:1,field:'visualAction',before,after:text,reason:'交接'}]}),source,script,'')
it('accepts blocking changes with intact merchandise and rejects changed facts', () => {
  expect(parse(after).edits).toHaveLength(1)
  for (const text of [after.replace('清香','鲜香'),after.replace('一袋','五袋'),after+'保证包邮',after+'售价￥9.9',after+'每袋净含量翻倍',after+'治疗失眠', after+'再拿清香蒸炒酱']) expect(parse(text).edits).toHaveLength(0)
})
it('binds director state to the review', () => {
  expect(reviewKey(source,script)).not.toBe(reviewKey(source,{...script,scenes:[{...script.scenes[0],highlightNote:'他仍不知情'}]}))
})
it('tracks concrete changes in holders, package use and placement without silently modifying text', () => {
  const scenes=['苏晴把她怀里的布包袱接过来。','韩秀兰怀里抱着随身布包袱。','苏晴把布包袱放到床尾。','小满把恐龙玩偶举高，奶奶弯腰去接。','小满抱着恐龙玩偶。','撕开酱袋，把酱倒在肉片上。','拿过那袋撕开的酱袋。','捏了捏袋子里的料包。','左手托着那盘扣肉。','桌上那盘扣肉还剩一半。'].map((visualAction,i)=>({...script.scenes[0], sceneIndex:i+1,visualAction}))
  const pairs = continuityWarnings(scenes).map(w=>w.scenes.join(','))
  expect(pairs).toEqual(expect.arrayContaining(['1,2','4,5','6,8','9,10']))
  expect(continuityWarnings([scenes[8],{...scenes[9],visualAction:'放回桌上，桌上那盘扣肉还剩一半。'}])).toHaveLength(0)
  expect(outlineWarnings([{afterPart:2,state:'母亲抱着随身布包袱，女儿手里拎着母亲的包袱。'}])).toHaveLength(1)
})
