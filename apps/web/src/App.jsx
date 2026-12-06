import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom';
import { Activity, ArrowLeft, ArrowUpRight, Bell, Bookmark, Camera, Check, ChevronDown, ChevronLeft, Compass, Github, Heart, Home, ImagePlus, Instagram, Linkedin, LogOut, MessageCircle, MoreHorizontal, Play, Plus, Search, Send, Settings2, ShieldCheck, Smile, Sparkles, UserRound, Users, Volume2, VolumeX, X, Youtube } from 'lucide-react';
import { api, pollConversation, pollNotifications, realtimeMode, realtimeUrl, uploadFile } from './api.js';
import { activeMessagingIdentity, decryptMessage, encryptAttachment, encryptMessage, ensureMessagingIdentity, getConversationKeys, retryMessagingRecovery } from './e2ee.js';

const prettyDate = value => new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(value));
const initials = user => (user?.displayName || user?.username || '?').slice(0, 1).toUpperCase();

function Brand({ compact = false }) { return <Link className={`brand ${compact ? 'brand-compact' : ''}`} to="/"><img src="/jengram-mark.webp" alt="Jengram logo"/><span>jengram</span><i>✦</i></Link>; }
function Avatar({ user, size = 'md', ring = false }) { return <span className={`avatar avatar-${size} ${ring ? 'avatar-ring' : ''}`}>{user?.avatarUrl ? <img src={user.avatarUrl} alt=""/> : <span>{initials(user)}</span>}</span>; }
function Button({ children, variant = 'soft', ...props }) { return <button className={`button button-${variant}`} {...props}>{children}</button>; }

function AuthScreen({ onSignedIn }) {
  const [mode, setMode] = useState('login'); const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  async function submit(event) {
    event.preventDefault(); setBusy(true); setError(''); const form = new FormData(event.currentTarget);
    const body = Object.fromEntries(form.entries());
    try { const result = await api(`/auth/${mode === 'login' ? 'login' : 'register'}`, { method: 'POST', body }); onSignedIn(result.user, body.password); }
    catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  return <main className="auth-shell"><section className="auth-art"><Brand/><div className="art-orbit orbit-one"/><div className="art-orbit orbit-two"/><div className="art-copy"><span className="eyebrow">A little closer</span><h1>Your people.<br/>Your moments.</h1><p>Make room for the little things worth sharing.</p><div className="avatar-stack"><Avatar size="lg" user={{displayName:'Maya'}}/><Avatar size="lg" user={{displayName:'Noah'}}/><Avatar size="lg" user={{displayName:'Iris'}}/><span>+ your circle</span></div></div><div className="auth-note">A softer corner of the internet <Sparkles size={15}/></div></section><section className="auth-panel"><div className="auth-form-wrap"><div className="mobile-brand"><Brand/></div><span className="eyebrow">WELCOME TO JENGRAM</span><h2>{mode === 'login' ? 'Come on in.' : 'Find your people.'}</h2><p className="muted">{mode === 'login' ? 'Pick up right where your people are.' : 'A little space for your favorite moments.'}</p><form onSubmit={submit} className="form-stack">{mode === 'register' && <><label>Your name<input name="displayName" autoComplete="name" placeholder="What should we call you?" required maxLength="60"/></label><label>Username<input name="username" autoComplete="username" placeholder="yourname" required minLength="3" maxLength="24" pattern="[A-Za-z0-9_]+"/></label></>}<label>Email address<input name="email" type="email" autoComplete="email" placeholder="you@example.com" required/></label><label>Password<input name="password" type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} placeholder="At least 10 characters" required minLength={mode === 'login' ? 1 : 10} maxLength="128"/></label>{error && <p className="error-box">{error}</p>}<Button variant="primary" disabled={busy}>{busy ? 'One moment…' : mode === 'login' ? 'Sign in' : 'Create your account'}<span>→</span></Button></form><p className="auth-toggle">{mode === 'login' ? 'New around here?' : 'Already have an account?'} <button onClick={() => {setMode(mode === 'login' ? 'register' : 'login');setError('');}}>{mode === 'login' ? 'Create an account' : 'Sign in'}</button></p><div className="auth-legal">By continuing, you agree to keep this little corner kind.</div></div></section></main>;
}

function Shell({ user, onLogout, children, unread = 0, unreadMessages = 0, onCompose, soundEnabled, onToggleSound }) {
  const [searchValue,setSearchValue] = useState('');const [results,setResults] = useState([]); const location=useLocation(); const navigate=useNavigate(); const searchRef=useRef();
  useEffect(()=>{let live=true;const term=searchValue.trim();if(term.length<2){setResults([]);return;}const timer=setTimeout(()=>api(`/search?q=${encodeURIComponent(term)}`).then(r=>live&&setResults(r.users)).catch(()=>{}),200);return()=>{live=false;clearTimeout(timer)}},[searchValue]);
  useEffect(()=>{setResults([]);setSearchValue('')},[location.pathname]);
  useEffect(()=>{const keydown=e=>{if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='k'){e.preventDefault();searchRef.current?.focus()}};window.addEventListener('keydown',keydown);return()=>window.removeEventListener('keydown',keydown)},[]);
  const nav=[['Home','/',Home],['Explore','/explore',Compass],['Messages','/messages',MessageCircle],['Notifications','/notifications',Bell],['Saved','/saved',Bookmark],['Profile',`/profile/${user.username}`,UserRound],['Settings','/settings',Settings2]];const visibleNav=user.isAdmin?[...nav,['Admin','/admin',ShieldCheck]]:nav;
  return <div className="app-layout"><aside className="sidebar"><Brand/><div className="search-box"><Search size={17}/><input ref={searchRef} value={searchValue} onChange={e=>setSearchValue(e.target.value)} placeholder="Search people" onKeyDown={e=>e.key==='Enter'&&navigate(`/explore?q=${encodeURIComponent(searchValue)}`)}/><kbd>⌘ K</kbd>{results.length>0&&<div className="search-results">{results.map(person=><Link to={`/profile/${person.username}`} key={person.id} className="search-result"><Avatar user={person}/><span><b>{person.displayName}</b><small>@{person.username}</small></span></Link>)}</div>}</div><nav className="side-nav">{visibleNav.map(([label,path,Icon])=><Link key={label} className={`nav-link ${location.pathname===path?'nav-active':''}`} to={path}><span className="nav-icon"><Icon size={21}/>{label==='Notifications'&&unread>0&&<i className="nav-dot"/>}{label==='Messages'&&unreadMessages>0&&<i className="nav-dot message-nav-dot" aria-label={`${unreadMessages} unread messages`}/>}</span><span>{label}</span>{label==='Messages'&&<small className="nav-note">Inbox</small>}</Link>)}<button className="nav-link" onClick={onCompose}><span className="nav-icon"><Plus size={21}/></span><span>Create</span></button></nav><div className="sidebar-bottom"><button className="sound-toggle" onClick={onToggleSound} aria-label={soundEnabled?'Mute notification sounds':'Enable notification sounds'} title={soundEnabled?'Mute notification sounds':'Enable notification sounds'}>{soundEnabled?<Volume2 size={17}/>:<VolumeX size={17}/>}<span>Notification sound {soundEnabled?'on':'off'}</span></button><div className="sidebar-user"><Avatar user={user}/><span><b>{user.displayName}</b><small>@{user.username}</small></span><button title="Log out" onClick={onLogout}><LogOut size={17}/></button></div><div className="sidebar-foot"><span>Made for your circle</span><span>© 2026 Jengram</span></div></div></aside><header className="mobile-header"><Brand compact/><div className="mobile-actions"><button className="sound-toggle sound-toggle-mobile" onClick={onToggleSound} aria-label={soundEnabled?'Mute notification sounds':'Enable notification sounds'} title={soundEnabled?'Mute notification sounds':'Enable notification sounds'}>{soundEnabled?<Volume2 size={19}/>:<VolumeX size={19}/>}</button><Link to="/saved" aria-label="Saved posts"><Bookmark size={20}/></Link><Link to="/settings" aria-label="Settings"><Settings2 size={20}/></Link>{user.isAdmin&&<Link to="/admin" aria-label="Admin dashboard"><ShieldCheck size={20}/></Link>}<Link to="/notifications"><Bell size={21}/>{unread>0&&<i className="nav-dot"/>}</Link><Link to={`/profile/${user.username}`} aria-label="Your profile"><Avatar user={user} size="sm"/></Link><button className="icon-button" title="Log out" aria-label="Log out" onClick={onLogout}><LogOut size={18}/></button></div></header><main className="main-content">{children}</main><nav className="mobile-nav"><Link to="/" className={location.pathname==='/'?'mobile-active':''}><Home size={22}/></Link><Link to="/explore" className={location.pathname==='/explore'?'mobile-active':''}><Compass size={22}/></Link><button onClick={onCompose} aria-label="Create a post"><Plus size={24}/></button><Link to="/messages" className={location.pathname==='/messages'?'mobile-active':''} aria-label={unreadMessages?`Messages, ${unreadMessages} unread`:'Messages'}><MessageCircle size={22}/>{unreadMessages>0&&<i className="message-nav-badge">{unreadMessages>99?'99+':unreadMessages}</i>}</Link><Link to={`/profile/${user.username}`} className={location.pathname===`/profile/${user.username}`?'mobile-active':''}><UserRound size={22}/></Link></nav></div>;
}

function Stories({ stories, me, onCreate }) {
  const [selected,setSelected] = useState(null);
  return <><div className="stories-strip"><button className="story-item" onClick={onCreate}><span className="story-ring story-add"><Avatar user={me}/><i><Plus size={13}/></i></span><small>Your story</small></button>{stories.map(story=><button className="story-item" key={story.username} onClick={()=>setSelected(story)}><span className="story-ring"><Avatar user={story}/></span><small>{story.username}</small></button>)}</div>{selected&&<div className="modal-backdrop" onClick={()=>setSelected(null)}><button className="modal-close" onClick={()=>setSelected(null)}><X/></button><div className="story-viewer" onClick={e=>e.stopPropagation()}>{selected.stories.map(item=><img key={item.id} src={item.mediaUrl}/>) }<div className="story-viewer-user"><Avatar user={selected}/><b>{selected.displayName}</b><small>{prettyDate(selected.stories.at(-1)?.createdAt)}</small></div></div></div>}</>;
}

function SafeImage({ src, alt, ...props }) {
  const fallback = '/media/demo/jengram_moments/alpine-dawn.jpg';
  const [imageSrc, setImageSrc] = useState(src || fallback);
  useEffect(() => setImageSrc(src || fallback), [src]);
  return <img {...props} src={imageSrc} alt={alt} onError={() => setImageSrc(current => current === fallback ? '/jengram-mark.webp' : fallback)}/>;
}

function SafeVideo({ src, poster, alt, ...props }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <SafeImage src={poster} alt={`${alt} preview`}/>;
  return <video {...props} src={src} poster={poster} aria-label={alt} onError={() => setFailed(true)}/>;
}

function PostCard({ post, user, onChanged, onProfile }) {
  const [liked,setLiked]=useState(post.likedByMe);const [likes,setLikes]=useState(post.likeCount);const [saved,setSaved]=useState(Boolean(post.savedByMe));const [comments,setComments]=useState(post.commentCount);const [showComments,setShowComments]=useState(false);const [commentList,setCommentList]=useState([]);const [draft,setDraft]=useState('');const [busy,setBusy]=useState(false);
  async function toggleLike(){const previous=liked;setLiked(!previous);setLikes(n=>n+(previous?-1:1));try{const result=await api(`/posts/${post.id}/like`,{method:'POST',body:{}});setLiked(result.liked);setLikes(result.likeCount)}catch{setLiked(previous);setLikes(n=>n+(previous?1:-1))}}
  async function openComments(){setShowComments(!showComments);if(!showComments)try{const result=await api(`/posts/${post.id}/comments`);setCommentList(current=>{const byId=new Map(result.comments.map(comment=>[comment.id,comment]));for(const comment of current)byId.set(comment.id,comment);return [...byId.values()]})}catch{}}
  async function addComment(e){e.preventDefault();if(!draft.trim())return;setBusy(true);try{const result=await api(`/posts/${post.id}/comments`,{method:'POST',body:{body:draft}});setCommentList(items=>[...items,result.comment]);setComments(n=>n+1);setDraft('')}catch(err){alert(err.message)}finally{setBusy(false)}}
  async function toggleSave(){const before=saved;setSaved(!before);try{await api(`/posts/${post.id}/save`,{method:before?'DELETE':'POST',body:before?undefined:{}})}catch(error){setSaved(before);alert(error.message)}}
  async function share(){const url=`${location.origin}/post/${post.id}`;try{await navigator.clipboard.writeText(url)}catch{window.prompt('Copy this post link',url)}}
  return <article className="post-card"><header className="post-header"><button className="post-author" onClick={()=>onProfile(post.author.username)}><Avatar user={post.author} size="md" ring/><span><b>{post.author.username}</b><small>{prettyDate(post.createdAt)}</small></span></button><button className="icon-button" aria-label="Post options" onClick={async()=>{if(post.userId===user.id&&confirm('Delete this post?')){try{await api(`/posts/${post.id}`,{method:'DELETE'});onChanged()}catch(e){alert(e.message)}}}}><MoreHorizontal size={21}/></button></header><button className="post-media" onDoubleClick={()=>!liked&&toggleLike()} aria-label="Post image">{post.mediaType==='video'?<SafeVideo src={post.mediaUrl} poster={post.posterUrl || '/media/demo/jengram_moments/alpine-dawn.jpg'} alt={post.caption||'Jengram video'} controls playsInline preload="metadata"/>:<SafeImage src={post.mediaUrl} alt={post.caption||`A photo shared by ${post.author.username}`}/>}<span className="media-glow"/></button><div className="post-actions"><div><button aria-label={liked?'Unlike':'Like'} className={liked?'liked':''} onClick={toggleLike}><Heart size={22} fill={liked?'currentColor':'none'}/></button><button aria-label="Comments" onClick={openComments}><MessageCircle size={21}/></button><button aria-label="Share" onClick={share}><Send size={20}/></button></div><button aria-label={saved?'Remove saved post':'Save post'} className={saved?'saved':''} onClick={toggleSave}><Bookmark size={21} fill={saved?'currentColor':'none'}/></button></div><div className="post-caption"><b>{likes.toLocaleString()} little loves</b>{post.caption&&<p><strong onClick={()=>onProfile(post.author.username)}>{post.author.username}</strong> {post.caption}</p>}{comments>0&&<button className="view-comments" onClick={openComments}>View all {comments} comments</button>}</div>{showComments&&<section className="comment-thread">{commentList.map(comment=><p key={comment.id}><b>{comment.author.username}</b> {comment.body}</p>)}<form onSubmit={addComment}><input value={draft} onChange={e=>setDraft(e.target.value)} placeholder="Add a thoughtful comment…" maxLength="1000"/><button disabled={busy||!draft.trim()}>Post</button></form></section>}</article>;
}

function HomePage({ user,onCompose,onStoryCreate,onProfile }) {
  const [stories,setStories]=useState([]);const [posts,setPosts]=useState([]);const [suggestions,setSuggestions]=useState([]);const [error,setError]=useState('');
  const refresh=useCallback(async()=>{try{const [feed,storyData,people]=await Promise.all([api('/feed'),api('/stories'),api('/suggestions')]);setPosts(feed.posts);setStories(storyData.stories);setSuggestions(people.users.slice(0,4));setError('')}catch(e){setError(e.message)}},[]);
  useEffect(()=>{refresh()},[refresh]);
  useEffect(()=>{window.addEventListener('jengram:refresh',refresh);return()=>window.removeEventListener('jengram:refresh',refresh)},[refresh]);
  async function toggleSuggestion(person){try{const result=person.isRequested||person.isFollowing?await api(`/follows/${person.id}`,{method:'DELETE'}):await api(`/follows/${person.id}`,{method:'POST',body:{}});setSuggestions(items=>items.map(item=>item.id===person.id?{...item,isFollowing:Boolean(result.following),isRequested:Boolean(result.requested)}:item))}catch(e){setError(e.message)}}
  return <div className="home-grid"><section className="feed-column"><div className="section-heading"><div><span className="eyebrow">YOUR LITTLE CORNER</span><h1>Good to see you, {user.displayName.split(' ')[0]} <span>✿</span></h1></div><Button onClick={onCompose}><Plus size={17}/> New post</Button></div><Stories stories={stories} me={user} onCreate={onStoryCreate}/>{error&&<p className="error-box">{error}</p>}{posts.length?posts.map(post=><PostCard key={post.id} post={post} user={user} onChanged={refresh} onProfile={onProfile}/>):<div className="empty-state"><span className="empty-icon"><Sparkles/></span><h3>Your feed is waiting for its first hello.</h3><p>Follow someone you know or share a moment of your own.</p><Button variant="primary" onClick={()=>location.href='/explore'}><Compass size={16}/> Find your people</Button></div>}</section><aside className="right-rail"><div className="profile-mini"><Avatar user={user} size="lg"/><span><b>{user.displayName}</b><small>@{user.username}</small></span><Link to={`/profile/${user.username}`}>View</Link></div><div className="rail-heading"><b>People you may know</b><Link to="/explore">See all</Link></div>{suggestions.map(person=><div className="suggestion" key={person.id}><button className="suggestion-person" onClick={()=>onProfile(person.username)}><Avatar user={person}/><span><b>{person.displayName}</b><small>@{person.username}</small></span></button><button className="follow-quick" onClick={()=>toggleSuggestion(person)}>{person.isFollowing?'Following':person.isRequested?'Requested':'Follow'}</button></div>)}<div className="rail-note"><div className="note-spark">✦</div><b>A little more you.</b><p>Your everyday is someone else's favorite story. Share a piece of it.</p><button onClick={onCompose}>Share a moment <span>↗</span></button></div><footer className="rail-footer">About · Guidelines · Privacy · Help<br/>© 2026 Jengram</footer></aside></div>;
}

function ReelPreview({ post, fallbackPoster }) {
  const host = useRef(null);
  const [failed,setFailed]=useState(false);
  useEffect(() => {
    const video = host.current;
    if (!video || !('IntersectionObserver' in window)) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) video.play().catch(() => {});
      else video.pause();
    }, { threshold: 0.55 });
    observer.observe(video);
    return () => observer.disconnect();
  }, []);
  if(failed)return <SafeImage src={post.posterUrl || fallbackPoster} alt={`${post.caption || 'Jengram reel'} preview`}/>;
  return <video ref={host} src={post.mediaUrl} poster={post.posterUrl || fallbackPoster} muted loop playsInline preload="metadata" aria-label={post.caption || 'Jengram reel'} onError={()=>setFailed(true)}/>;
}

function ReelViewer({ post, fallbackPoster, onClose, onProfile, onLike }) {
  const [liked, setLiked] = useState(post.likedByMe);
  const [likes, setLikes] = useState(post.likeCount);
  async function toggleLike() {
    const old = liked; setLiked(!old); setLikes(value => value + (old ? -1 : 1));
    try { const result = await api(`/posts/${post.id}/like`, { method: 'POST', body: {} }); setLiked(result.liked); setLikes(result.likeCount); onLike(result); }
    catch { setLiked(old); setLikes(value => value + (old ? 1 : -1)); }
  }
  async function share() { try { await navigator.clipboard.writeText(location.origin + `/explore?reel=${post.id}`); } catch {} }
  return <div className="reel-backdrop" onMouseDown={event => event.target === event.currentTarget && onClose()}>
    <button className="reel-close" aria-label="Close reel" onClick={onClose}><X size={22}/></button>
    <section className="reel-viewer" aria-label="Reel player">
      <SafeVideo src={post.mediaUrl} poster={post.posterUrl || fallbackPoster} alt={post.caption || 'Jengram reel'} autoPlay controls playsInline loop/>
      <div className="reel-caption"><button onClick={() => { onClose(); onProfile(post.author.username); }}><Avatar user={post.author} size="sm"/><b>@{post.author.username}</b></button><p>{post.caption}</p></div>
      <div className="reel-actions"><button aria-label={liked ? 'Unlike reel' : 'Like reel'} onClick={toggleLike}><Heart fill={liked ? 'currentColor' : 'none'}/><b>{likes}</b></button><button aria-label="Share reel" onClick={share}><Send/><b>Share</b></button></div>
    </section>
  </div>;
}

function ExplorePage({ user,onProfile }) {
  const [posts,setPosts]=useState([]);const [busy,setBusy]=useState(true);const [query,setQuery]=useState(new URLSearchParams(location.search).get('q')||'');const [people,setPeople]=useState([]);const [suggestions,setSuggestions]=useState([]);const [tab,setTab]=useState('all');const [selectedReel,setSelectedReel]=useState(null);
  useEffect(()=>{let live=true;api('/explore').then(d=>live&&setPosts(d.posts)).catch(e=>alert(e.message)).finally(()=>live&&setBusy(false));return()=>{live=false}},[]);
  useEffect(()=>{let live=true;api('/suggestions').then(d=>live&&setSuggestions(d.users)).catch(()=>{});return()=>{live=false}},[]);
  useEffect(()=>{if(query.trim().length<2){setPeople([]);return}let live=true;const timer=setTimeout(()=>api(`/search?q=${encodeURIComponent(query)}`).then(d=>live&&setPeople(d.users)).catch(()=>{}),180);return()=>{live=false;clearTimeout(timer)}},[query]);
  const fallbackPoster='/media/demo/jengram_moments/alpine-dawn.jpg';
  const visible=posts.filter(post=>(tab==='all'||(tab==='reels'?post.mediaType==='video':post.mediaType==='image'))&&(!query.trim()||post.caption.toLowerCase().includes(query.toLowerCase())||post.author.username.toLowerCase().includes(query.toLowerCase())));
  async function toggleSuggested(person){try{const result=person.isRequested||person.isFollowing?await api(`/follows/${person.id}`,{method:'DELETE'}):await api(`/follows/${person.id}`,{method:'POST',body:{}});setSuggestions(items=>items.map(item=>item.id===person.id?{...item,isFollowing:Boolean(result.following),isRequested:Boolean(result.requested)}:item))}catch{}}
  async function likeInViewer(result){if(!selectedReel)return;setPosts(items=>items.map(post=>post.id===selectedReel.id?{...post,likedByMe:result.liked,likeCount:result.likeCount}:post));setSelectedReel(post=>post?{...post,likedByMe:result.liked,likeCount:result.likeCount}:post)}
  return <div className="page-wrap explore-page">
    <header className="explore-hero"><div><span className="eyebrow">JENGRAM DISCOVER</span><h1>Find your next <em>favorite</em>.</h1><p>Little moments, big views, and new people to follow.</p></div><label className="explore-search"><Search size={18}/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search people, places, moments"/></label><div className="explore-color-orb"/></header>
    {people.length>0&&<div className="people-results"><h3>People</h3>{people.map(person=><button onClick={()=>onProfile(person.username)} key={person.id}><Avatar user={person}/><span><b>{person.displayName}</b><small>@{person.username}</small></span>{person.isFollowing?<Check size={17}/>:<Users size={17}/>}</button>)}</div>}
    {suggestions.length>0&&<section className="explore-suggestions"><div className="explore-suggestions-heading"><div><span className="eyebrow">MAKE YOUR CIRCLE</span><h2>People to meet</h2></div></div><div className="explore-suggestion-list">{suggestions.map(person=><article className="explore-suggestion" key={person.id}><button className="explore-suggestion-person" onClick={()=>onProfile(person.username)}><Avatar user={person}/><span><b>{person.displayName}</b><small>@{person.username}</small></span></button><button className="follow-quick" onClick={()=>toggleSuggested(person)}>{person.isFollowing?'Following':person.isRequested?'Requested':'Follow'}</button></article>)}</div></section>}
    <div className="explore-toolbar"><div><span className="eyebrow">A FRESH MIX</span><h2>Explore the feed</h2></div><nav aria-label="Explore content filter">{[['all','For you'],['photos','Photos'],['reels','Reels']].map(([key,label])=><button key={key} className={tab===key?'selected':''} onClick={()=>setTab(key)}>{label}{key==='reels'&&<Play size={13} fill="currentColor"/>}</button>)}</nav></div>
    {busy?<div className="loading-line">Finding little moments?</div>:visible.length?<div className="explore-grid">{visible.map((post,i)=><button className={`explore-tile ${i%9===1||i%9===6?'tile-tall':''} ${post.mediaType==='video'?'reel-tile':''}`} key={post.id} onClick={()=>post.mediaType==='video'?setSelectedReel(post):onProfile(post.author.username)} aria-label={post.mediaType==='video'?`Watch reel: ${post.caption}`:`View post by ${post.author.username}`}>{post.mediaType==='video'?<ReelPreview post={post} fallbackPoster={fallbackPoster}/>:<SafeImage loading="lazy" src={post.mediaUrl} alt={post.caption||'Jengram community photo'}/>}<div className="tile-overlay"><span><Heart size={16} fill="currentColor"/>{post.likeCount}</span><span><MessageCircle size={16} fill="currentColor"/>{post.commentCount}</span><p><b>@{post.author.username}</b> {post.caption}</p></div>{post.mediaType==='video'&&<i className="reel-play"><Play size={14} fill="currentColor"/></i>}</button>)}</div>:<div className="empty-state compact-empty"><span className="empty-icon"><Sparkles/></span><h3>{tab==='reels'?'More reels are on the way':'Nothing matches just yet'}</h3><p>Share a moment with your circle or try a different search.</p><Link to="/">Go to your feed</Link></div>}
    {selectedReel&&<ReelViewer key={selectedReel.id} post={selectedReel} fallbackPoster={fallbackPoster} onClose={()=>setSelectedReel(null)} onProfile={onProfile} onLike={likeInViewer}/>}
  </div>;
}
function ProfilePage({ user, onProfile, onCompose }) {
  const { username } = useParams();
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(true);
  const [editing, setEditing] = useState(false);
  const [connections, setConnections] = useState('');
  const [error, setError] = useState('');
  const isMe = username === user.username;
  const load = useCallback(() => {
    setBusy(true); setError('');
    return api(`/profiles/${username}`).then(setData).catch(e => setError(e.message)).finally(() => setBusy(false));
  }, [username]);
  useEffect(() => { load(); }, [load]);
  async function follow() {
    try {
      await api(`/follows/${data.profile.id}`, { method: data.profile.isFollowing || data.profile.isRequested ? 'DELETE' : 'POST', body: {} });
      await load();
    } catch (e) { setError(e.message); }
  }
  async function message() {
    try { const { conversation } = await api('/conversations', { method: 'POST', body: { username } }); location.href = `/messages?conversation=${conversation.id}`; }
    catch (e) { setError(e.message); }
  }
  if (busy) return <div className="loading-line">Loading profile?</div>;
  if (!data) return <div className="empty-state"><h2>{error || 'Profile not found'}</h2><Link to="/explore">Explore Jengram</Link></div>;
  return <div className="profile-page">
    <div className="profile-top">
      <Avatar user={data.profile} size="xxl" ring />
      <div className="profile-info">
        <div className="profile-name-row">
          <div><h1>{data.profile.username}{data.profile.isPrivate && <small className="private-label"> ? Private</small>}</h1><p>{data.profile.displayName}</p></div>
          {isMe ? <Button onClick={() => setEditing(true)}><Settings2 size={16} /> Edit profile</Button> : <><Button variant={data.profile.isFollowing ? 'soft' : 'primary'} onClick={follow}>{data.profile.isFollowing ? 'Following' : data.profile.isRequested ? 'Requested' : 'Follow'}</Button><Button onClick={message}><MessageCircle size={16} /> Message</Button></>}
        </div>
        <div className="profile-stats">
          <button className="profile-stat-button" onClick={() => setConnections('followers')} aria-label={`View ${data.profile.followerCount} followers`}><b>{data.profile.followerCount}</b><span>followers</span></button>
          <button className="profile-stat-button" onClick={() => setConnections('following')} aria-label={`View ${data.profile.followingCount} following`}><b>{data.profile.followingCount}</b><span>following</span></button>
        </div>
        <p className="profile-bio">{data.profile.bio || 'Finding the little things worth sharing ?'}</p>
        {data.profile.website && <a className="profile-website" href={data.profile.website} target="_blank" rel="noreferrer">{data.profile.website.replace(/^https?:\/\//, '')}</a>}
      </div>
    </div>
    {error && <p className="error-box" role="alert">{error}</p>}
    <div className="profile-tabs"><span><Camera size={15} /> POSTS</span></div>
    {data.postsHidden ? <div className="empty-state compact-empty"><span className="empty-icon"><Users /></span><h3>This account is private</h3><p>Follow this account to see their photos and videos.</p></div> : data.posts.length ? <div className="profile-grid">{data.posts.map(post => <button key={post.id} onClick={() => { if (post.userId === user.id) onCompose(); }} aria-label={`Post by ${data.profile.username}: ${post.caption || 'photo'}`}>{post.mediaType === 'video' ? <SafeVideo src={post.mediaUrl} poster={post.posterUrl || '/media/demo/jengram_moments/alpine-dawn.jpg'} alt={post.caption || 'Jengram post'} muted loop playsInline preload="metadata" /> : <SafeImage src={post.mediaUrl} alt={post.caption || 'Jengram post'} />}<div><Heart size={16} fill="currentColor" /> {post.likeCount}<MessageCircle size={16} fill="currentColor" /> {post.commentCount}</div></button>)}</div> : <div className="empty-state compact-empty"><span className="empty-icon"><ImagePlus /></span><h3>No posts shared yet</h3>{isMe && <Button variant="primary" onClick={() => onCompose()}><Plus size={16} /> Share your first moment</Button>}</div>}
    {editing && <EditProfile user={user} onClose={() => setEditing(false)} onSaved={async () => { await api('/auth/me').then(() => window.location.reload()); }} />}
    {connections && <ProfileConnectionsModal username={username} type={connections} currentUserId={user.id} onClose={() => setConnections('')} onProfile={name => { setConnections(''); onProfile(name); }} />}
  </div>;
}

function ProfileConnectionsModal({ username, type, currentUserId, onClose, onProfile }) {
  const [users, setUsers] = useState([]); const [offset, setOffset] = useState(0); const [total, setTotal] = useState(0); const [busy, setBusy] = useState(true); const [error, setError] = useState('');
  const load = useCallback(async (nextOffset = 0) => {
    setBusy(true); setError('');
    try { const result = await api(`/profiles/${username}/connections?type=${type}&offset=${nextOffset}&limit=50`); setUsers(current => nextOffset ? [...current, ...result.users] : result.users); setOffset(nextOffset + result.users.length); setTotal(result.total); }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }, [username, type]);
  useEffect(() => { load(0); }, [load]);
  async function toggleFollow(person) {
    try {
      const result = person.isFollowing || person.isRequested ? await api(`/follows/${person.id}`, { method: 'DELETE' }) : await api(`/follows/${person.id}`, { method: 'POST', body: {} });
      setUsers(current => current.map(item => item.id === person.id ? { ...item, isFollowing: Boolean(result.following), isRequested: Boolean(result.requested) } : item));
    } catch (e) { setError(e.message); }
  }
  return <Modal title={type === 'followers' ? 'Followers' : 'Following'} onClose={onClose}><div className="connection-list" role="list">
    {users.map(person => <div className="connection-row" role="listitem" key={person.id}><button className="connection-person" onClick={() => onProfile(person.username)}><Avatar user={person} /><span><b>{person.displayName}</b><small>@{person.username}</small></span></button>{person.id === currentUserId ? <Button variant="soft" disabled>You</Button> : <Button variant={person.isFollowing ? 'soft' : 'primary'} onClick={() => toggleFollow(person)}>{person.isFollowing ? 'Following' : person.isRequested ? 'Requested' : 'Follow'}</Button>}</div>)}
    {busy && <p className="muted">Loading {type}?</p>}{error && <p className="error-box" role="alert">{error}</p>}{!busy && !error && users.length === 0 && <p className="muted">No {type} to show yet.</p>}{!busy && offset < total && <Button onClick={() => load(offset)}>Load more</Button>}
  </div></Modal>;
}

function EditProfile({ user, onClose, onSaved }) {
  const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [avatarKey, setAvatarKey] = useState('');
  async function submit(e) {
    e.preventDefault(); setBusy(true); const form = new FormData(e.currentTarget);
    try { await api('/profiles/me', { method: 'PUT', body: { displayName: form.get('displayName'), bio: form.get('bio'), website: form.get('website'), avatarKey: avatarKey || undefined } }); await onSaved(); }
    catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }
  async function avatar(e) { const file = e.target.files?.[0]; if (!file) return; try { const result = await uploadFile(file, 'avatar'); setAvatarKey(result.key); } catch (err) { setError(err.message); } }
  return <Modal title="Edit your profile" onClose={onClose}><form className="form-stack" onSubmit={submit}><label>Profile picture<input type="file" accept="image/*" onChange={avatar} /></label><label>Name<input name="displayName" defaultValue={user.displayName} maxLength="60" required /></label><label>Website<input name="website" type="url" defaultValue={user.website || ''} maxLength="200" placeholder="https://example.com" /></label><label>Bio<textarea name="bio" defaultValue={user.bio} maxLength="160" rows="3" placeholder="A little about you?" /></label>{error && <p className="error-box" role="alert">{error}</p>}<Button variant="primary" disabled={busy}>{busy ? 'Saving?' : 'Save changes'}</Button></form></Modal>;
}

function MessagesPage({ user, credentialPassword, initialConversation }) {
  const [threads, setThreads] = useState([]);
  const [active, setActive] = useState(initialConversation || new URLSearchParams(location.search).get('conversation') || '');
  const [messages, setMessages] = useState([]); const [draft, setDraft] = useState(''); const [attachment, setAttachment] = useState(null);
  const [uploading, setUploading] = useState(false); const [peerQuery, setPeerQuery] = useState(''); const [people, setPeople] = useState([]);
  const [socketState, setSocketState] = useState('connecting'); const [cryptoReady, setCryptoReady] = useState(false); const [keyFingerprint, setKeyFingerprint] = useState(''); const [keyRecoveryReady, setKeyRecoveryReady] = useState(false);
  const [keyDirectory, setKeyDirectory] = useState({}); const [cryptoError, setCryptoError] = useState(''); const [messageError, setMessageError] = useState(''); const [messageSending, setMessageSending] = useState(false); const [recoveryBusy, setRecoveryBusy] = useState(false);
  const socketRef = useRef(null); const identityRef = useRef(null); const keyDirectoryRef = useRef(null); const bottom = useRef(); const fileRef = useRef();
  const activeThread = threads.find(thread => thread.id === active);
  const loadThreads = useCallback(() => api('/conversations').then(data => setThreads(data.conversations)).catch(() => {}), []);
  useEffect(() => { loadThreads(); }, [loadThreads]);
  useEffect(() => {
    let live = true;
    if (peerQuery.trim().length < 2) { setPeople([]); return; }
    const timer = setTimeout(() => api(`/search?q=${encodeURIComponent(peerQuery)}`).then(data => live && setPeople(data.users)).catch(() => {}), 180);
    return () => { live = false; clearTimeout(timer); };
  }, [peerQuery]);
  useEffect(() => {
    if (active) return;
    if (realtimeMode === 'poll') { const timer = setInterval(loadThreads, 8000); return () => clearInterval(timer); }
    const socket = new WebSocket(realtimeUrl());
    socket.onmessage = event => { try { const data = JSON.parse(event.data); if (data.type === 'message.new') loadThreads(); } catch {} };
    return () => socket.close();
  }, [active, loadThreads]);
  useEffect(() => {
    if (!active) return;
    let live = true;
    identityRef.current = null; keyDirectoryRef.current = null; setCryptoReady(false); setCryptoError(''); setMessageError(''); setMessages([]);
    (async () => {
      try {
        const identities = await ensureMessagingIdentity(user.id, credentialPassword); identityRef.current = identities; setKeyFingerprint(activeMessagingIdentity(identities).fingerprint); setKeyRecoveryReady(identities.some(identity => identity.deviceId === 'recovery'));
        const directory = await getConversationKeys(active); keyDirectoryRef.current = directory; setKeyDirectory(directory);
        const data = await api(`/conversations/${active}/messages`);
        const decrypted = await Promise.all(data.messages.map(message => decryptMessage(message, identities)));
        if (live) { setMessages(decrypted); setCryptoReady(true); }
        await api(`/conversations/${active}/read`, { method: 'POST', body: {} });
        if (live) { await loadThreads(); window.dispatchEvent(new CustomEvent('jengram:messages-read')); }
      } catch (error) { if (live) setCryptoError(`Secure messaging setup failed: ${error.message}`); }
    })();
    const socket = realtimeMode === 'poll' ? pollConversation(active) : new WebSocket(realtimeUrl()); socketRef.current = socket;
    socket.onopen = () => setSocketState('connected'); socket.onclose = () => setSocketState('offline'); socket.onerror = () => setSocketState('offline');
    socket.onmessage = async event => {
      try {
        const data = JSON.parse(event.data);
        if (data.type === 'message.new' && data.conversationId === active) {
          let identities = identityRef.current;
          for (let attempt = 0; (!identities || !identities.length) && attempt < 50; attempt++) { await new Promise(resolve => setTimeout(resolve, 100)); identities = identityRef.current; }
          if (!identities?.length) return;
          const decrypted = await decryptMessage(data.message, identities);
          setMessages(items => items.some(item => item.id === data.message.id) ? items : [...items, decrypted]);
          if (data.message.senderId !== user.id) await api(`/conversations/${active}/read`, { method: 'POST', body: {} }).catch(() => {});
          await loadThreads(); window.dispatchEvent(new CustomEvent('jengram:messages-read'));
        }
        if (data.type === 'error') setMessageError(data.error);
      } catch (error) { setMessageError(`Could not read this message. ${error.message}`); }
    };
    return () => { live = false; socket.close(); socketRef.current = null; setCryptoReady(false); };
  }, [active, credentialPassword, loadThreads, user.id]);
  useEffect(() => { bottom.current?.scrollIntoView({ behavior: 'smooth' }); }, [messages, active]);
  async function startChat(person) {
    try { const { conversation } = await api('/conversations', { method: 'POST', body: { username: person.username } }); await loadThreads(); setActive(conversation.id); setPeerQuery(''); setPeople([]); history.replaceState(null, '', `/messages?conversation=${conversation.id}`); }
    catch (error) { setMessageError(error.message); }
  }
  async function pickMessageImage(event) {
    const file = event.target.files?.[0]; if (!file) return;
    setUploading(true);
    try { const encrypted = await encryptAttachment(file); const uploaded = await uploadFile(encrypted.file, 'message'); setAttachment({ key: uploaded.key, preview: URL.createObjectURL(file), metadata: encrypted.metadata }); }
    catch (error) { setMessageError(error.message); }
    finally { setUploading(false); event.target.value = ''; }
  }
  async function send(event) {
    event.preventDefault(); const body = draft.trim(); if ((!body && !attachment) || messageSending) return;
    if (!cryptoReady || !keyDirectoryRef.current || !identityRef.current?.length) { setMessageError('Secure chat is still preparing. Your draft is safe; try again in a moment.'); return; }
    setMessageSending(true); setMessageError('');
    try {
      let directory = await getConversationKeys(active);
      for (let attempt = 0; attempt < 8 && Object.values(directory).some(member => !member?.publicKey); attempt++) { await new Promise(resolve => setTimeout(resolve, 500)); directory = await getConversationKeys(active); }
      keyDirectoryRef.current = directory; setKeyDirectory(directory);
      const activeIdentity = activeMessagingIdentity(identityRef.current);
      const encryptedBody = await encryptMessage({ body, attachment: attachment?.metadata || null }, active, user.id, activeIdentity.deviceId, directory);
      const result = await api(`/conversations/${active}/messages`, { method: 'POST', body: { encryptedBody, mediaKey: attachment?.key } });
      const decrypted = await decryptMessage(result.message, identityRef.current);
      setMessages(items => items.some(message => message.id === decrypted.id) ? items : [...items, decrypted]);
      setDraft(''); if (attachment) URL.revokeObjectURL(attachment.preview); setAttachment(null); await loadThreads();
    } catch (error) { setMessageError(`Message was not sent. Your draft is still here. ${error.message}`); }
    finally { setMessageSending(false); }
  }
  async function retryRecovery() {
    setRecoveryBusy(true); setMessageError('');
    try {
      const result = await retryMessagingRecovery(user.id);
      identityRef.current = result.identities;
      setKeyRecoveryReady(result.identities.some(identity => identity.deviceId === 'recovery'));
      const { messages: history } = await api(`/conversations/${active}/messages`);
      const decrypted = await Promise.all(history.map(message => decryptMessage(message, result.identities)));
      setMessages(decrypted);
      await loadThreads();
      const unreadable = decrypted.some(message => message.decryptError || message.body === '[This message predates this device or needs messaging recovery]');
      if (unreadable && !result.hasLegacyKey) {
        setMessageError('This device does not have the older local key. Open this account’s Messages on the device where the older messages were readable, leave it online briefly to finish recovery, then retry here.');
      } else if (unreadable) {
        setMessageError('Some messages still have no recoverable key on this device. Keep this older device signed in to Messages while recovery retries, then try again.');
      } else setMessageError('Recovery check complete. All messages available to this device are readable.');
    } catch (error) { setMessageError(`Could not retry message recovery. ${error.message}`); }
    finally { setRecoveryBusy(false); }
  }
  function backToInbox() { setActive(''); setMessages([]); history.replaceState(null, '', '/messages'); loadThreads(); }
  return <div className={`messages-layout ${active ? 'chat-open' : 'inbox-open'}`}>
    <aside className="inbox">
      <div className="inbox-top"><div><span className="eyebrow">YOUR PEOPLE</span><h1>Messages</h1></div><button className="icon-button" aria-label="New message" onClick={() => document.getElementById('new-chat')?.focus()}><Plus /></button></div>
      <label className="inbox-search"><Search size={16} /><input id="new-chat" value={peerQuery} onChange={event => setPeerQuery(event.target.value)} placeholder="Find someone to message" /></label>
      {people.length > 0 && <div className="new-chat-results">{people.map(person => <button key={person.id} onClick={() => startChat(person)}><Avatar user={person} /><span><b>{person.displayName}</b><small>@{person.username}</small></span><Plus size={16} /></button>)}</div>}
      <div className="thread-list">{threads.map(thread => <button key={thread.id} className={`thread-item ${thread.id === active ? 'thread-active' : ''} ${thread.unreadCount ? 'thread-unread' : ''}`} onClick={() => { setActive(thread.id); history.replaceState(null, '', `/messages?conversation=${thread.id}`); }}>
        <Avatar user={thread.peer} size="lg" /><span className="thread-summary"><b>{thread.peer.displayName}</b><small>@{thread.peer.username}</small><small>{thread.lastMessage || (thread.hasMedia ? '?? Photo' : 'Say hello')}</small></span>{thread.lastMessageAt && <time>{prettyDate(thread.lastMessageAt)}</time>}{thread.unreadCount > 0 && <span className="thread-unread-badge" aria-label={`${thread.unreadCount} unread messages`}>{thread.unreadCount > 99 ? '99+' : thread.unreadCount}</span>}
      </button>)}{!threads.length && <div className="inbox-empty"><MessageCircle size={24} /><b>Your conversations start here.</b><p>Search for a friend to send a message.</p></div>}</div>
      <div className="online-note"><i /> End-to-end encrypted. Recovery {keyRecoveryReady ? 'ready on your account' : 'will be enabled after a password sign-in'}. Your key: {keyFingerprint || 'setting up'}</div>
    </aside>
    <section className="chat-panel">{activeThread ? <>
      <header className="chat-header"><button className="chat-back icon-button" aria-label="Back to conversations" onClick={backToInbox}><ChevronLeft /></button><Link to={`/profile/${activeThread.peer.username}`} className="chat-peer"><Avatar user={activeThread.peer} /><span><b>{activeThread.peer.displayName}</b><small>@{activeThread.peer.username}</small></span></Link><small className="crypto-fingerprint" title="Compare this fingerprint with your friend out of band">Key: {Object.values(keyDirectory).find(item=>item.userId===activeThread.peer.id)?.fingerprint || 'not set up yet'}</small><span className={`connection-state ${socketState}`} aria-live="polite">{socketState === 'connected' ? '? Connected' : '? Reconnecting'}</span></header>
      <div className="chat-messages" aria-live="polite">{messages.length === 0 ? <div className="chat-start"><Avatar user={activeThread.peer} size="xl" /><h2>Say hello to {activeThread.peer.displayName.split(' ')[0]}.</h2><p>Something small is a lovely place to start.</p></div> : messages.map(message => <div className={`message-row ${message.isMine || message.senderId === user.id ? 'mine' : ''}`} key={message.id}><div className="message-bubble">{message.mediaUrl && <img src={message.mediaUrl} alt="Shared image" />}{message.body && <p>{message.body}</p>}<time>{prettyDate(message.createdAt)}</time></div></div>)}{attachment && <div className="message-row mine"><div className="message-bubble"><img src={attachment.preview} alt="Image to send" /></div></div>}<div ref={bottom} /></div>
      {cryptoError && <p className="error-box message-send-error" role="alert">{cryptoError}</p>}{messages.some(message => message.decryptError || message.body === '[This message predates this device or needs messaging recovery]') && <div className="message-recovery-notice" role="status"><span>Some older messages could not be opened. Recovery works when the device that still has the original message key signs in and opens Messages.</span><Button variant="soft" disabled={recoveryBusy} onClick={retryRecovery}>{recoveryBusy ? 'Retrying…' : 'Retry recovery'}</Button></div>}{messageError && <p className="error-box message-send-error" role="alert">{messageError}</p>}
      <form className="chat-composer" onSubmit={send}><input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp,image/avif" hidden onChange={pickMessageImage} /><button type="button" aria-label="Share an image" className="icon-button" disabled={uploading} onClick={() => fileRef.current?.click()}><ImagePlus size={19} /></button><input value={draft} onChange={event => { setDraft(event.target.value); setMessageError(''); }} placeholder={uploading ? 'Uploading image...' : 'Write a message'} maxLength="4000" aria-label="Write a message" /><button className="send-message" disabled={(!draft.trim() && !attachment) || uploading || messageSending || !cryptoReady} title={!cryptoReady ? (cryptoError || 'Preparing secure chat') : messageSending ? 'Sending message' : 'Send message'} aria-label="Send message"><Send size={18} /></button></form>
    </> : <div className="no-chat"><span className="chat-stamp"><MessageCircle size={29} /></span><h2>Little notes, just for you two.</h2><p>Choose someone from your inbox or start a new conversation.</p><Button variant="primary" onClick={() => document.getElementById('new-chat')?.focus()}><Plus size={16} /> New message</Button><small>Real-time and private, just between you.</small></div>}</section>
  </div>;
}

function NotificationsPage({ onProfile }) {const [items,setItems]=useState([]);const [error,setError]=useState('');const load=useCallback(()=>api('/notifications').then(d=>{const requests=new Set();setItems(d.notifications.filter(item=>{if(item.kind!=='follow_request'||!item.actor?.id)return true;if(requests.has(item.actor.id))return false;requests.add(item.actor.id);return true}))}).catch(e=>setError(e.message)),[]);useEffect(()=>{load();api('/notifications/read',{method:'POST',body:{}}).catch(()=>{})},[load]);async function requestAction(id,action){try{await api(`/follow-requests/${id}${action==='accept'?'/accept':''}`,{method:action==='accept'?'POST':'DELETE',body:action==='accept'?{}:undefined});setItems(all=>all.filter(item=>item.actor?.id!==id||item.kind!=='follow_request'))}catch(e){setError(e.message)}}return <div className="page-wrap notifications-page"><span className="eyebrow">A LITTLE LOVE</span><h1>Notifications</h1><p>When your people show up for you, you’ll see it here.</p>{error&&<p className="error-box" role="alert">{error}</p>}{items.length?items.map(item=><div className="notification-row" key={item.id}><button className="notification-content" onClick={()=>item.actor&&onProfile(item.actor.username)}><Avatar user={item.actor||{displayName:'Jengram'}}/><span><b>{item.actor?.displayName||'A Jengram member'}</b> {item.kind==='follow_request'?'requested to follow you':item.kind==='follow'?'started following you':item.kind==='like'?'loved your post':item.kind==='comment'?'left a comment on your post':'sent you a message'}<small>{item.actor?.username&&<span>@{item.actor.username} - </span>}{prettyDate(item.createdAt)}</small></span></button>{item.kind==='follow_request'&&item.actor&&<div className="follow-request-actions"><Button variant="primary" onClick={()=>requestAction(item.actor.id,'accept')}>Accept</Button><Button onClick={()=>requestAction(item.actor.id,'decline')}>Decline</Button></div>}{!item.readAt&&<i/>}</div>):<div className="empty-state compact-empty"><span className="empty-icon"><Bell/></span><h3>Quiet for now</h3><p>Your next little hello will show up here.</p></div>}</div>}

function SavedPage({user,onProfile}){const [posts,setPosts]=useState([]);const [error,setError]=useState('');const load=useCallback(()=>api('/saved').then(d=>setPosts(d.posts)).catch(e=>setError(e.message)),[]);useEffect(()=>{load()},[load]);return <div className="page-wrap"><div className="page-title"><span className="eyebrow">JUST FOR YOU</span><h1>Saved posts</h1><p>Your private collection of moments.</p></div>{error&&<p className="error-box">{error}</p>}{posts.length?posts.map(post=><PostCard key={post.id} post={post} user={user} onProfile={onProfile} onChanged={load}/>):<div className="empty-state compact-empty"><span className="empty-icon"><Bookmark/></span><h3>Your saved collection is empty</h3><p>Save a post and it will be here for you.</p><Link to="/explore">Explore posts</Link></div>}</div>}

function AdminPage(){
  const [overview,setOverview]=useState(null);const [users,setUsers]=useState([]);const [total,setTotal]=useState(0);const [query,setQuery]=useState('');const [error,setError]=useState('');const [busy,setBusy]=useState(true);
  const load=useCallback(async search=>{setBusy(true);setError('');try{const [summary,list]=await Promise.all([api('/admin/overview'),api(`/admin/users?q=${encodeURIComponent(search||'')}`)]);setOverview(summary.overview);setUsers(list.users);setTotal(list.total)}catch(e){setError(e.message)}finally{setBusy(false)}},[]);
  useEffect(()=>{load('')},[load]);
  return <div className="page-wrap admin-page"><span className="eyebrow">PRIVATE ADMIN VIEW</span><h1>Jengram overview</h1><p>Account and engagement totals. Private message content is never included.</p>{error&&<p className="error-box" role="alert">{error}</p>}
    {overview&&<div className="admin-metrics">{[['Members',overview.userCount,Users],['Posts',overview.postCount,ImagePlus],['Follows',overview.followCount,UserRound],['Likes',overview.likeCount,Heart],['Comments',overview.commentCount,MessageCircle],['Messages',overview.messageCount,Send],['Active stories',overview.activeStoryCount,Sparkles],['Active sessions',overview.activeSessionCount,Activity]].map(([label,value,Icon])=><article className="admin-metric" key={label}><Icon size={18}/><span>{label}</span><b>{Number(value).toLocaleString()}</b></article>)}</div>}
    <div className="admin-users-head"><div><h2>Member engagement</h2><small>{total} accounts</small></div><form onSubmit={event=>{event.preventDefault();load(query)}}><Search size={16}/><input value={query} onChange={event=>setQuery(event.target.value)} placeholder="Search members"/><Button>Search</Button></form></div>
    {busy?<p>Loading engagement…</p>:<div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Member</th><th>Posts</th><th>Followers</th><th>Following</th><th>Likes received</th><th>Comments received</th><th>Likes given</th><th>Comments given</th><th>Messages sent</th></tr></thead><tbody>{users.map(person=><tr key={person.id}><td><Link to={`/profile/${person.username}`}><b>{person.displayName}</b><small>@{person.username}</small></Link></td><td>{person.postCount}</td><td>{person.followerCount}</td><td>{person.followingCount}</td><td>{person.likesReceived}</td><td>{person.commentsReceived}</td><td>{person.likesGiven}</td><td>{person.commentsGiven}</td><td>{person.messagesSent}</td></tr>)}</tbody></table>{!users.length&&<p className="muted">No matching accounts.</p>}</div>}
  </div>
}

const creatorLinks = [
  { label: 'LinkedIn', handle: 'jeevandeep-k', href: 'https://linkedin.com/in/jeevandeep-k', Icon: Linkedin, tone: 'linkedin' },
  { label: 'GitHub', handle: 'Jeevandeep2', href: 'https://github.com/Jeevandeep2', Icon: Github, tone: 'github' },
  { label: 'YouTube', handle: '@trial4learn', href: 'https://youtube.com/@trial4learn', Icon: Youtube, tone: 'youtube' },
  { label: 'Instagram', handle: '@jeevandeepk260', href: 'https://instagram.com/jeevandeepk260', Icon: Instagram, tone: 'instagram' },
];

function AboutPage(){
  return <div className="page-wrap about-page">
    <Link className="about-back-link" to="/settings"><ArrowLeft size={16}/> Back to settings</Link>
    <section className="about-hero">
      <div className="about-hero-copy"><span className="eyebrow">THE PEOPLE BEHIND THE CIRCLE</span><h1>About <span>Jengram</span></h1><p>A little closer to the people and ideas that matter.</p></div>
      <div className="about-orbit about-orbit-one"/><div className="about-orbit about-orbit-two"/><img src="/jengram-mark.webp" alt="" className="about-hero-mark"/>
    </section>
    <section className="creator-card" aria-labelledby="creator-title">
      <div className="creator-monogram" aria-hidden="true"><span>JK</span><i><Sparkles size={16}/></i></div>
      <div className="creator-copy"><span className="creator-kicker"><span/> FOUNDER &amp; DEVELOPER</span><h2 id="creator-title">Jeevandeep K</h2><p className="creator-role">Founder &amp; Developer of Jengram <span>·</span> AI &amp; Data Science Engineering Student <span>·</span> UVCE Bengaluru</p><p className="creator-intro">I founded and built Jengram as an original social app for bringing people closer through the moments they share. As an AI and Data Science Engineering student at UVCE Bengaluru, I’m curious about Artificial Intelligence, Machine Learning and Data Science, and how thoughtful technology can make everyday life better. I’m also interested in innovation, entrepreneurship and learning by building.</p></div>
    </section>
    <section className="about-social-section" aria-labelledby="connect-title"><div className="about-section-heading"><div><span className="eyebrow">AROUND THE WEB</span><h2 id="connect-title">Let’s connect</h2></div><p>Find me, follow along, or explore what I’m building.</p></div>
      <div className="creator-social-grid">{creatorLinks.map(({label,handle,href,Icon,tone})=><a key={label} className={`creator-social-card ${tone}`} href={href} target="_blank" rel="noopener noreferrer" aria-label={`${label}: ${handle} (opens in a new tab)`}><span className="creator-social-icon"><Icon size={21} strokeWidth={2}/></span><span className="creator-social-copy"><small>{label}</small><b>{handle}</b></span><ArrowUpRight className="creator-social-arrow" size={17}/></a>)}</div>
    </section>
    <section className="about-story-grid">
      <article className="about-story-card"><span className="about-story-icon"><Heart size={18}/></span><span className="eyebrow">WHY JENGRAM EXISTS</span><h2>Closer, by design.</h2><p>Jengram is an original social app for sharing the little moments that bring friends together. It pairs a warm, thoughtful interface with real profiles, posts, stories and private conversations.</p></article>
      <article className="about-story-card about-mission-card"><span className="about-story-icon"><Sparkles size={18}/></span><span className="eyebrow">OUR MISSION</span><h2>Make room for your people.</h2><p>Build a more personal corner of the internet—one that makes it easy to share, discover and stay in touch, while giving people control over their account and connections.</p></article>
    </section>
    <footer className="about-footer"><div><img src="/jengram-mark.webp" alt=""/><span><b>Jengram</b><small>Made for your circle.</small></span></div><p><span>Version 1.0.0</span><span className="about-footer-dot">·</span><span>Created by Jeevandeep K</span></p><small className="about-credit">An original independent project. Starter feed photography and video are credited in the <a href="https://github.com/Jeevandeep2/Jengram/blob/jengram-next/apps/api/demo-media/CREDITS.md" target="_blank" rel="noopener noreferrer">media credits</a>.</small></footer>
  </div>;
}

function SettingsPage(){const [isPrivate,setIsPrivate]=useState(false);const [busy,setBusy]=useState(true);const [saving,setSaving]=useState(false);const [error,setError]=useState('');const [notice,setNotice]=useState('');useEffect(()=>{api('/settings').then(d=>setIsPrivate(d.settings.isPrivate)).catch(e=>setError(e.message)).finally(()=>setBusy(false))},[]);async function save(value){setIsPrivate(value);setSaving(true);setError('');setNotice('');try{const d=await api('/settings',{method:'PUT',body:{isPrivate:value}});setIsPrivate(d.settings.isPrivate);setNotice('Privacy setting saved.')}catch(e){setIsPrivate(!value);setError(e.message)}finally{setSaving(false)}}return <div className="page-wrap settings-page"><span className="eyebrow">YOUR ACCOUNT</span><h1>Settings</h1><p>Choose who can see your posts.</p><Link to="/settings/about" className="settings-about-card"><span className="settings-about-icon"><Sparkles size={18}/></span><span><b>About Jengram</b><small>Meet the creator and learn what we’re building.</small></span><ArrowUpRight size={17}/></Link><section className="settings-card"><div><b>Private account</b><p>Only approved followers can view your posts and stories.</p></div><label className="switch-control"><input type="checkbox" checked={isPrivate} disabled={busy||saving} onChange={e=>save(e.target.checked)}/><span>{isPrivate?'On':'Off'}</span></label></section>{busy&&<p>Loading settings…</p>}{saving&&<p>Saving…</p>}{notice&&<p className="success-note" role="status">{notice}</p>}{error&&<p className="error-box" role="alert">{error}</p>}<p className="muted">You can update your display name, bio, and profile picture from your profile using “Edit profile”.</p></div>}

function SharedPostPage({user,onProfile}){const {postId}=useParams();const [post,setPost]=useState(null);const [error,setError]=useState('');useEffect(()=>{api(`/posts/${postId}`).then(d=>setPost(d.post)).catch(e=>setError(e.message))},[postId]);return <div className="page-wrap share-page">{error?<div className="empty-state"><h2>{error}</h2><Link to="/explore">Explore Jengram</Link></div>:post?<PostCard post={post} user={user} onProfile={onProfile} onChanged={()=>api(`/posts/${postId}`).then(d=>setPost(d.post)).catch(e=>setError(e.message))}/>:<div className="loading-line">Loading post…</div>}</div>}

function Modal({title,onClose,children}) {return <div className="modal-backdrop" onMouseDown={e=>e.target===e.currentTarget&&onClose()}><section className="modal-card"><header><h2>{title}</h2><button className="icon-button" onClick={onClose}><X size={20}/></button></header>{children}</section></div>}
function ComposeModal({user,onClose,onPosted,storyOnly=false}) {const [file,setFile]=useState(null);const [caption,setCaption]=useState('');const [preview,setPreview]=useState('');const [busy,setBusy]=useState(false);const [error,setError]=useState('');useEffect(()=>{if(!file){setPreview('');return}const url=URL.createObjectURL(file);setPreview(url);return()=>URL.revokeObjectURL(url)},[file]);async function submit(e){e.preventDefault();if(!file)return;setBusy(true);setError('');try{const uploaded=await uploadFile(file,storyOnly?'story':'post');if(storyOnly)await api('/stories',{method:'POST',body:{mediaKey:uploaded.key}});else await api('/posts',{method:'POST',body:{mediaKey:uploaded.key,mediaType:file.type.startsWith('video/')?'video':'image',caption}});onPosted();onClose()}catch(err){setError(err.message)}finally{setBusy(false)}}return <Modal title={storyOnly?'Share a story':'Create a post'} onClose={onClose}><form className="compose-form" onSubmit={submit}><label className={`upload-area ${preview?'has-preview':''}`}>{preview?(file.type.startsWith('video/')?<video src={preview} controls/>:<img src={preview} alt="Selected preview"/>):<><span className="upload-orb"><ImagePlus/></span><b>Choose a photo or video</b><small>JPG, PNG, WebP, MP4 or WebM</small><em>Browse files</em></>}<input type="file" accept="image/jpeg,image/png,image/webp,image/avif,video/mp4,video/webm" onChange={e=>setFile(e.target.files[0]||null)} hidden/></label>{!storyOnly&&<label className="caption-label">Say a little something<textarea value={caption} onChange={e=>setCaption(e.target.value)} maxLength="2200" rows="3" placeholder="What’s the story behind this moment?"/><small>{caption.length}/2200</small></label>}{error&&<p className="error-box">{error}</p>}<Button variant="primary" disabled={!file||busy}>{busy?'Sharing…':storyOnly?'Share story':'Share with your circle'}</Button></form></Modal>}

function App() {
  const [user,setUser]=useState(undefined);const [credentialPassword,setCredentialPassword]=useState(null);const [unread,setUnread]=useState(0);const [unreadMessages,setUnreadMessages]=useState(0);const [compose,setCompose]=useState('');const [soundEnabled,setSoundEnabled]=useState(()=>localStorage.getItem('jengram:notification-sound')!=='off');const audioContext=useRef(null);const navigate=useNavigate();const location=useLocation();const params=new URLSearchParams(location.search);
  useEffect(()=>{api('/auth/me').then(d=>setUser(d.user)).catch(()=>setUser(null))},[]);
  useEffect(()=>{if(!user?.id)return;ensureMessagingIdentity(user.id,credentialPassword).catch(error=>console.warn('Secure messaging key setup is unavailable on this device:',error.message)).finally(()=>setCredentialPassword(null))},[user?.id]);
  useEffect(()=>{if(!user?.id){setUnreadMessages(0);return}let socket;let retry;let stopped=false;const refresh=()=>api('/conversations/unread-count').then(data=>setUnreadMessages(data.count)).catch(()=>{});const connect=()=>{if(stopped||realtimeMode==='poll')return;socket=new WebSocket(realtimeUrl());socket.onmessage=event=>{try{if(JSON.parse(event.data).type==='message.new')refresh()}catch{}};socket.onclose=()=>{if(!stopped)retry=window.setTimeout(connect,2500)}};refresh();connect();const interval=window.setInterval(refresh,realtimeMode==='poll'?10000:20000);const onRead=()=>refresh();window.addEventListener('jengram:messages-read',onRead);return()=>{stopped=true;clearTimeout(retry);clearInterval(interval);window.removeEventListener('jengram:messages-read',onRead);socket?.close()}},[user?.id]);
  useEffect(()=>{localStorage.setItem('jengram:notification-sound',soundEnabled?'on':'off')},[soundEnabled]);
  useEffect(()=>{if(!user)return;api('/notifications').then(d=>setUnread(d.unreadCount)).catch(()=>{})},[user,location.pathname]);
  useEffect(()=>{if(!user)return;let socket;let retry;let stopped=false;const connect=()=>{if(stopped)return;socket=realtimeMode==='poll'?pollNotifications():new WebSocket(realtimeUrl());socket.onmessage=event=>{let data;try{data=JSON.parse(event.data)}catch{return}if(data.type!=='notification.new')return;setUnread(value=>value+1);if(soundEnabled){try{const Audio=window.AudioContext||window.webkitAudioContext;if(!Audio)return;const context=audioContext.current||(audioContext.current=new Audio());const play=()=>{const now=context.currentTime;[880,1174].forEach((frequency,index)=>{const oscillator=context.createOscillator();const gain=context.createGain();const at=now+index*.11;oscillator.type='sine';oscillator.frequency.value=frequency;gain.gain.setValueAtTime(.0001,at);gain.gain.exponentialRampToValueAtTime(.11,at+.025);gain.gain.exponentialRampToValueAtTime(.0001,at+.18);oscillator.connect(gain);gain.connect(context.destination);oscillator.start(at);oscillator.stop(at+.19)})};if(context.state==='suspended')context.resume().then(play).catch(()=>{});else play()}catch{}}};socket.onclose=()=>{if(!stopped)retry=window.setTimeout(connect,2500)}};connect();return()=>{stopped=true;clearTimeout(retry);socket?.close()}},[user,soundEnabled]);
  async function handleSignedIn(signedInUser,password){
    setCredentialPassword(password);
    try { await ensureMessagingIdentity(signedInUser.id,password); }
    catch (error) { console.warn('Secure messaging key setup will retry after sign-in:',error.message); }
    setUser(signedInUser);
  }
  async function logout(){await api('/auth/logout',{method:'POST',body:{}}).catch(()=>{});setCredentialPassword(null);setUser(null);navigate('/login')};function goProfile(name){navigate(`/profile/${name}`)}if(user===undefined)return <div className="boot-screen"><Brand/><div className="loading-line">Just a moment…</div></div>;if(!user)return <Routes><Route path="*" element={<AuthScreen onSignedIn={handleSignedIn}/>}/></Routes>;return <Shell user={user} onLogout={logout} unread={unread} unreadMessages={unreadMessages} soundEnabled={soundEnabled} onToggleSound={()=>setSoundEnabled(value=>!value)} onCompose={()=>setCompose('post')}><Routes><Route path="/" element={<HomePage user={user} onCompose={()=>setCompose('post')} onStoryCreate={()=>setCompose('story')} onProfile={goProfile}/>}/><Route path="/login" element={<Navigate to="/" replace/>}/><Route path="/explore" element={<ExplorePage user={user} onProfile={goProfile}/>}/><Route path="/messages" element={<MessagesPage key={params.get('conversation')||'inbox'} user={user} credentialPassword={credentialPassword} initialConversation={params.get('conversation')}/>}/><Route path="/notifications" element={<NotificationsPage onProfile={goProfile}/>}/><Route path="/saved" element={<SavedPage user={user} onProfile={goProfile}/>}/><Route path="/settings" element={<SettingsPage/>}/><Route path="/settings/about" element={<AboutPage/>}/><Route path="/admin" element={user.isAdmin?<AdminPage/>:<Navigate to="/" replace/>}/><Route path="/post/:postId" element={<SharedPostPage user={user} onProfile={goProfile}/>}/><Route path="/profile/:username" element={<ProfilePage user={user} onProfile={goProfile} onCompose={()=>setCompose('post')}/>}/><Route path="/create" element={<HomePage user={user} onCompose={()=>setCompose('post')} onStoryCreate={()=>setCompose('story')} onProfile={goProfile}/>}/><Route path="*" element={<Navigate to="/" replace/>}/></Routes>{compose&&<ComposeModal user={user} storyOnly={compose==='story'} onClose={()=>setCompose('')} onPosted={()=>{window.dispatchEvent(new CustomEvent('jengram:refresh'))}}/>}</Shell>;
}

export default App;
