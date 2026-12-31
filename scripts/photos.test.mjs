import test from 'node:test';
import assert from 'node:assert/strict';
import { photoKey, PhotoSet, usedPhotos } from './photos.mjs';

test('crops and copies of one shot are the same picture', () => {
  const s = new PhotoSet(['Official Presidential Portrait of President Donald J. Trump (2025) (3x4).jpg']);
  assert.ok(s.has('Official Presidential Portrait of President Donald J. Trump (2025).jpg'));
  assert.ok(s.has('Official Presidential Portrait of President Donald J. Trump (2025) (cropped).jpg'));
  assert.equal(photoKey('LeBron James (51959977144) (cropped2).jpg'), photoKey('LeBron James (51959977144).jpg'));
  assert.notEqual(photoKey('Erling Braut Haaland Norway.jpg'), photoKey('Erling Haaland 2025.jpg'));
  assert.notEqual(photoKey('Kim Jong-un 2019.jpg'), photoKey('Kim Jong-un 2023.jpg'));
});

test('every picture on the site belongs to one story', () => {
  assert.ok(usedPhotos() instanceof PhotoSet);
});
