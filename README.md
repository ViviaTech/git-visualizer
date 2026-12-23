# Git Graph Map

See your git history in VS Code as a list, a map or a galaxy.

![A repository on the map: open branches below main, finished ones above it](docs/map.png)

## Three views

**List.** Newest first, one card per day, with the branches drawn next to it.

![The list, with the details of a commit on the right](docs/list.png)

**Map.** Time goes from left to right. Work in progress is below main, finished work above it. Zoom with the mouse wheel, from single commits to whole years.

**Galaxy.** Every commit is a star, from the first one in the centre to today on the rim. Press `P` to watch your project grow.

![The galaxy growing from the first commit](docs/galaxy.gif)

## What you can do

- **Search** branches, commits, authors and files with `/`.
- **Follow a file.** Pick one in the search, or right-click it in the Explorer. Only the commits that changed it stay bright, and `N` goes to the next one.
- **Compare** two commits with Ctrl + click, or click a branch to compare it with main.
- **Push and pull** from the toolbar. It shows how many commits are waiting on each side, and asks before it pushes.
- **Right-click** a commit or a branch to check it out, merge it, cherry-pick it, revert it, or start a branch or a tag.
- **See your stashes**, what is in them and where you made them. Apply or delete them from there.
- **See if the tests passed** on GitHub, next to each commit, and which branches have a pull request.
- **Find what is new** since your last visit.
- **Spot trouble early.** The map says which open branches change the same files.

![The history of one file: other commits fade](docs/file-history.png)

## Make it yours

Press `,` or the sliders button in the toolbar.

- Four themes: Calm, Neon, Minimal and Greyscale.
- Four sets of branch colours. *Clear* is made for people who are colour-blind.
- How much colour glows around everything, how much space there is between rows, and what the list shows.
- Right-click a branch to give it a colour of your own.

It follows your VS Code theme: dark, light or high contrast.

![The four themes](docs/themes.png)

## Keys

| Key | What it does |
| --- | --- |
| `/` or `Ctrl+F` | Search |
| `V` | Next view |
| `H` | Go to where you are |
| `0` | Show everything, or back to the top of the list |
| `N` | Next new commit, or the next one that changed the file you follow |
| `B` | Show or hide the branches |
| `A` | Commits by one person |
| `,` | Change how it looks |
| `Esc` | Close, or clear a filter |

The `?` button shows the rest.

## Privacy

Everything is read from your own copy of the repository. Two things ask GitHub, and you can turn off each of them in the settings:

| Setting | What it sends |
| --- | --- |
| `gitGraphMap.showPullRequests` | The repository's name, pull request numbers and commit hashes, for pull requests and tests |
| `gitGraphMap.showPhotos` | The repository's name and some commit hashes, for people's photos |

It uses your GitHub sign-in in VS Code if there is one. Public repositories work without it.

## Working on it

You need Node.js and git.

```sh
npm install
npm test
node dev/make-test-repo.mjs   # makes a repository to look at
npm run preview               # shows it at http://localhost:5178
npm run vsix                  # packs the extension
```

`npm run preview -- <folder or GitHub link>` shows any other repository. The preview changes nothing: push, merge and the like only say what they would do.
