const fs = require('fs');
const vm = require('vm');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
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
      assert(practicePlan.capstone.title && practicePlan.capstone.description && practicePlan.material.includes('原谱'), id);
    }
  }
}
assert.equal(ids.size, 48);
assert.equal(checks.size, 144);
assert.equal(scores.size, 44);
assert.equal(capstones.join(','), 'w3d4,w6d4,w9d4,w12d4');
console.log('Curriculum PASS: 48 distinct lessons, 144 specific physical checks, 44 original rhythm-valid sight prompts, four graded-repertoire capstones, stable IDs and duration.');
const exact = {
  'reinagle-op1-no4': ['reinagle',4,'RCM 2022 · Preparatory A'],
  'beyer-op101-no39': ['beyer',27,'RCM 2022 · Preparatory A'],
  'hook-op37-lesson2': ['hook',8,'RCM 2022 · Preparatory B'],
  'gurlitt-op117-no6': ['gurlitt',3,'RCM 2022 · Level 1']
};
const capPieces = weeks.flatMap(w=>w.sessions).filter(l=>l.practicePlan.capstone).map(l=>l.practicePlan.capstone);
for (const [index,cap] of capPieces.entries()){
  const [name,page,grade]=exact[cap.id];
  assert.equal(cap.scoreImage,'assets/scores/'+name+'.webp');
  assert.equal(cap.sourcePage,page);assert.equal(cap.grade,grade);
  assert.ok(cap.edition && cap.composer && cap.work && cap.scoreUrl.endsWith('#page='+page));
  assert.ok(cap.syllabusUrl.startsWith('https://teacherportal.rcmusic.com/'));
  assert.ok(!cap.original&&!cap.staves, 'no invented substitute score');
  const bytes=fs.readFileSync(cap.scoreImage);
  assert.equal(bytes.subarray(0,4).toString(),'RIFF');
  assert.equal(bytes.subarray(8,12).toString(),'WEBP');
  assert.ok(bytes.length>10000);
  const scoreHashes={
    reinagle:'69c869cfe8645e900388386c217c7d9deeba420c9496710a2dc575e5b618a8b7',
    beyer:'afc31a15ab3e2b6b310fa0824eb9c90d97509ceab8a783ddad1697d64a5a0dc8',
    hook:'b229a089358650d475c9def685db962f8a6ecf7a9c75f177e5b59c13c8d80196',
    gurlitt:'7c4c2dacb784680559de2893672b1aa729f4af540251f41f7a9902d411bc511e'
  };
  assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'),scoreHashes[name]);
  const prepared=weeks.slice(index*3,index*3+3).flatMap(w=>w.sessions).filter(l=>l.practicePlan.pieceStudy?.ref===cap.id);
  assert.ok(prepared.length>=3,'at least three prior lessons build the piece');
  assert.ok(prepared.every(l=>l.practicePlan.pieceStudy.focus&&l.practicePlan.material));
  assert.equal(meta.curriculumStages[index].capstone,cap.title);
}
console.log('Historical scores PASS: exact source pages, published editions, syllabus provenance, offline score assets, three or more scaffold lessons per piece.');

const concepts=weeks.flatMap(w=>w.sessions).map(s=>s.practicePlan.gameConcept);
assert.equal(new Set(concepts.map(c=>c.question)).size,48);
assert.ok(concepts.every(c=>c.teach&&c.options.length===2&&c.options[c.answer]&&new Set(c.options).size===2));
console.log('Linear concepts PASS: 48 distinct teaching/check scenes.');
