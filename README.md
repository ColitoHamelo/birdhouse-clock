# Birdhouse Clock

The files of the Birdhouse Clock phone app, at https://birdhouse-clock.vercel.app

Each commit is one edition. The website is built from this repository: whatever is pushed to `main` goes live
at that address by itself, and each phone picks it up the next time the clock is opened.

Please do not rename or remove the files: phones that already keep the clock look for them by name.

`api/calendar.js` is the one part that runs on the server. The Outfit page sends it a private calendar link, and it sends
back the titles and times for the day. It opens only Google, iCloud and Outlook calendar links, and keeps nothing.
