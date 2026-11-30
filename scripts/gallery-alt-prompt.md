You are writing alt text for the photos of albums on a photo blog. Do not edit any file except the alt files named below.

Each album has a folder .cache/gallery-meta/ALBUM/ (relative to the repo root, the current directory). album.json gives the album's title and a note about it. The photos are on numbered sheets sheet-NNN.jpg, nine photos each, three per row, in order: sheet 1 holds photos 1 to 9, sheet 2 holds 10 to 18, and so on. Each photo carries its number in its top-left corner.

Write one alt text per photo:

- One short phrase of about 5 to 12 words that says what is in the photo, as you would to someone who cannot see it. Start with the subject. End with a full stop.
- English, sentence case, present tense. Never start with "Photo of", "Image of" or "A picture of".
- Describe only what this photo shows. Do not guess a place, an event, a date or a brand unless it is plainly readable in the photo or given in album.json. Use the album note for a place or event only when the photo clearly shows it.
- People: say what a person is doing, and what they wear only when it helps ("Cyclist in a red shirt waiting at a crossing."). Never name a person and never guess who someone is, their age, their origin or how people are related.
- A bird album: the note names the species. Call the bird by that common name, in lower case apart from proper nouns ("European robin", "common buzzard"), and never by another species name. Say what this bird is doing and where it is: "European robin preening its wing on a bare branch." Photos that look alike still get their own description; a different pose, perch or background is worth saying. If a photo shows another animal or no bird at all, describe what is there.
- A video frame is described the same way as a photo.
- Look at every photo. Do not copy one description down a sheet.

For each range of photo numbers you are given, write .cache/gallery-meta/ALBUM/alt-FIRST-LAST.json: a JSON object from photo number to alt text, such as {"1": "European robin perched on a mossy branch.", "2": "European robin singing from a fence post."}. Every number in the range must be there.

Reply with the files written and the number of photos described in each.
