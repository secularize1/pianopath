const fs = require('fs');
const vm = require('vm');
const assert = require('node:assert/strict');
const context = { window: {} };
vm.createContext(context);
vm.runInContext(fs.readFileSync('data.js', 'utf8'), context);
const { meta, weeks, phases } = context.window.PIANO_DATA;
const ids = new Set(), titles = new Set(), checks = new Set(), scores = new Set(), capstones = [];
assert.equal(weeks.length, 12);
assert.equal(meta.curriculumStages.length, 4);
for (const [index, stage] of meta.curriculumStages.entries()) {
  assert.equal(stage.phase, phases[index]);
  assert.equal(stage.weeks[0], index * 3 + 1);
  assert.equal(stage.weeks[1], index * 3 + 3);
}
for (const [wi, week] of weeks.entries()) {
  assert.equal(week.n, wi + 1);
  assert.equal(week.phase, phases[Math.floor(wi / 3)]);
  assert.equal(week.sessions.length, 4);
  for (const [di, lesson] of week.sessions.entries()) {
    const { id, title, authenticPractice, passStandard, practicePlan, steps } = lesson;
    assert.equal(id, `w${wi + 1}d${di + 1}`);
    assert(!ids.has(id)); ids.add(id);
    assert(!titles.has(title)); titles.add(title);
    assert.equal(authenticPractice, true);
    assert.equal(lesson.duration, 60);
    assert.equal(practicePlan.checks.length, 3);
    for (const item of practicePlan.checks) {
      assert.equal(typeof item, 'string');
      assert(item.length >= 5, id);
      assert(!checks.has(item), id + ' repeats a generic check: ' + item);
      checks.add(item);
      assert(passStandard.includes(item), id);
    }
    assert(practicePlan.material.length > 15 && practicePlan.challenge.length > 5 && practicePlan.fallback.length > 5, id);
    assert.equal(steps.length, 7);
    assert.equal(steps[0].start, 0);
    for (const [si, step] of steps.entries()) {
      assert.equal(step.end - step.start, step.minutes, id);
      if (si) assert.equal(step.start, steps[si - 1].end, id);
      assert(step.detail && step.cue, id);
    }
    assert.equal(steps.at(-1).end, 60, id);
    if (wi > 0) {
      const score = practicePlan.sightScore;
      assert(['treble','bass'].includes(score.clef), id);
      assert([3,4].includes(score.meter[0]) && score.meter[1] === 4, id);
      assert(score.measures.length >= 2, id);
      for (const bar of score.measures) {
        assert.equal(bar.reduce((sum, event) => sum + event.beats, 0), score.meter[0], id);
        for (const event of bar) {
          assert(/^(rest|[A-G](?:#|b)?[3-5])$/.test(event.note), id);
          assert([.5,1,2,4].includes(event.beats), id);
        }
      }
      const key = JSON.stringify(score);
      assert(!scores.has(key), id + ' repeats the entire reading prompt');
      scores.add(key);
    }
    if (practicePlan.capstone) {
      assert.equal((wi + 1) % 3, 0, id);
      assert.equal(di, 3, id);
      capstones.push(id);
      assert(practicePlan.capstone.title && practicePlan.capstone.description && practicePlan.material.includes('原创'), id);
    }
  }
}
assert.equal(ids.size, 48);
assert.equal(checks.size, 144);
assert.equal(scores.size, 44);
assert.equal(capstones.join(','), 'w3d4,w6d4,w9d4,w12d4');
console.log('Curriculum PASS: 48 distinct lessons, 144 specific physical checks, 44 original rhythm-valid sight prompts, four original capstones, stable IDs and duration.');

for(const week of weeks)for(const lesson of week.sessions){const cap=lesson.practicePlan.capstone;if(!cap)continue;assert.ok(cap.original===true&&cap.staves.length>=1);const bars=cap.staves[0].measures.length;assert.ok(bars>=4);for(const stave of cap.staves){assert.equal(stave.measures.length,bars);for(const bar of stave.measures)assert.equal(bar.reduce((sum,n)=>sum+n.beats,0),4)}}
console.log('Complete score PASS: all four stage pieces include every authored bar and synchronized staff duration.');
