import './style.css'
import { enterClub } from './club.ts'

// Keep the menu, seed links, saves and gameplay shortcuts behind one check.
enterClub(() => {
  import('./main.ts').catch(() => {
    document.querySelector('#screen')!.innerHTML =
      '<section class="panel"><p>MyCraft couldn’t load. Please reload to try again.</p></section>'
  })
})
