'use strict';

const webXcvrElements = {
	connect: document.getElementById('webxcvrConnect'),
	ptt: document.getElementById('webxcvrPtt'),
	timer: document.getElementById('webxcvrTimer'),
	audio: document.getElementById('webxcvrAudio')
};
let webXcvrUa = null;
let webXcvrSession = null;
let webXcvrConnected = false;
let webXcvrPttOn = false;
let webXcvrCallStarted = 0;
let webXcvrCallTimer = null;
let webXcvrRxTimer = null;
let webXcvrLastRxBytes = null;
let webXcvrLastRxAt = 0;
let webXcvrRxBusy = false;
let webXcvrAttempt = 0;

function webXcvrMessage(message) {
	const escaped = String(message).replace(/[&<>"]/g, char => ({
		'&': '&amp;',
		'<': '&lt;',
		'>': '&gt;',
		'"': '&quot;'
	})[char]);
	statMsg('Web Transceiver: ' + escaped);
}

function webXcvrSetPtt(enabled) {
	webXcvrPttOn = enabled;
	webXcvrElements.ptt.classList.toggle('webxcvr-keyed', enabled);
	webXcvrElements.ptt.setAttribute('aria-pressed', enabled ? 'true' : 'false');
}

function webXcvrFormatDuration(seconds) {
	const minutes = Math.floor(seconds / 60);
	const remainder = seconds % 60;
	return String(minutes).padStart(2, '0') + ':' + String(remainder).padStart(2, '0');
}

function webXcvrStartCallTimer() {
	webXcvrCallStarted = Date.now();
	webXcvrElements.timer.hidden = false;
	webXcvrElements.timer.textContent = '00:00';
	clearInterval(webXcvrCallTimer);
	webXcvrCallTimer = setInterval(() => {
		const elapsed = Math.floor((Date.now() - webXcvrCallStarted) / 1000);
		webXcvrElements.timer.textContent = webXcvrFormatDuration(elapsed);
	}, 1000);
}

function webXcvrMonitorRx() {
	clearInterval(webXcvrRxTimer);
	webXcvrLastRxBytes = null;
	webXcvrLastRxAt = 0;
	webXcvrRxTimer = setInterval(async () => {
		if(!webXcvrSession || !webXcvrSession.connection || webXcvrRxBusy)
			return;
		webXcvrRxBusy = true;
		try {
			const stats = await webXcvrSession.connection.getStats();
			let bytes = 0;
			stats.forEach(report => {
				if(report.type === 'inbound-rtp' && (report.kind === 'audio' || report.mediaType === 'audio'))
					bytes += report.bytesReceived || 0;
			});
			if(webXcvrLastRxBytes !== null && bytes > webXcvrLastRxBytes)
				webXcvrLastRxAt = Date.now();
			webXcvrLastRxBytes = bytes;
			webXcvrElements.connect.classList.toggle('webxcvr-rx', Date.now() - webXcvrLastRxAt < 1000);
		} catch(error) {
			clearInterval(webXcvrRxTimer);
			webXcvrRxTimer = null;
			webXcvrMessage('Could not monitor incoming audio: ' + error.message);
		} finally {
			webXcvrRxBusy = false;
		}
	}, 200);
}

function webXcvrReset() {
	webXcvrUa = null;
	webXcvrSession = null;
	webXcvrConnected = false;
	webXcvrCallStarted = 0;
	clearInterval(webXcvrCallTimer);
	clearInterval(webXcvrRxTimer);
	webXcvrCallTimer = null;
	webXcvrRxTimer = null;
	webXcvrRxBusy = false;
	webXcvrElements.connect.disabled = false;
	webXcvrElements.connect.textContent = 'Connect';
	webXcvrElements.connect.classList.remove('webxcvr-connected', 'webxcvr-rx');
	webXcvrElements.ptt.disabled = true;
	webXcvrElements.ptt.classList.remove('webxcvr-connected');
	webXcvrSetPtt(false);
	webXcvrElements.timer.hidden = true;
	webXcvrElements.audio.srcObject = null;
}

function webXcvrDisconnect(message) {
	const session = webXcvrSession;
	const ua = webXcvrUa;
	const wasKeyed = webXcvrPttOn;
	if(session) {
		if(wasKeyed) {
			try {
				session.sendDTMF('#');
			} catch(error) {
				webXcvrMessage('Could not send PTT unkey before disconnect: ' + error.message);
			}
		}
	}
	webXcvrReset();
	if(session)
		session.terminate();
	if(ua)
		ua.stop();
	if(message)
		webXcvrMessage(message);
}

function webXcvrAttachSession(session, attempt) {
	if(attempt !== webXcvrAttempt) {
		session.terminate();
		return;
	}
	webXcvrSession = session;
	const peerConnection = session.connection;
	if(!peerConnection) {
		webXcvrDisconnect('The browser media connection was not created.');
		return;
	}
	peerConnection.addEventListener('track', event => {
		if(session !== webXcvrSession || event.track.kind !== 'audio')
			return;
		webXcvrElements.audio.srcObject = event.streams[0] || new MediaStream([event.track]);
		webXcvrElements.audio.play().catch(error => {
			webXcvrMessage('Could not play incoming audio: ' + error.message);
		});
	});
	session.on('confirmed', () => {
		if(attempt !== webXcvrAttempt || session !== webXcvrSession)
			return;
		webXcvrConnected = true;
		webXcvrElements.connect.disabled = false;
		webXcvrElements.connect.textContent = 'Disconnect';
		webXcvrElements.connect.classList.add('webxcvr-connected');
		webXcvrElements.ptt.disabled = false;
		webXcvrElements.ptt.classList.add('webxcvr-connected');
		webXcvrStartCallTimer();
		webXcvrMonitorRx();
		webXcvrMessage('Connected to the local ASL node. PTT is off.');
	});
	session.on('ended', () => {
		if(attempt === webXcvrAttempt && webXcvrUa && session === webXcvrSession)
			webXcvrDisconnect('Call ended.');
	});
	session.on('failed', event => {
		if(attempt === webXcvrAttempt && webXcvrUa && session === webXcvrSession)
			webXcvrDisconnect('Call failed: ' + (event.cause || 'unknown cause') + '.');
	});
}

function webXcvrPlaceCall(attempt) {
	const host = window.location.hostname;
	try {
		const session = webXcvrUa.call('sip:701@' + host, {
			mediaConstraints: {audio: true, video: false},
			pcConfig: {iceServers: []}
		});
		if(!session)
			webXcvrDisconnect('Asterisk did not start the SIP call.');
		else if(session !== webXcvrSession)
			webXcvrAttachSession(session, attempt);
	} catch(error) {
		webXcvrDisconnect('Could not start the SIP call: ' + error.message);
	}
}

function webXcvrConnect() {
	if(webXcvrUa)
		return;
	if(!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
		webXcvrMessage('Open AllScan over HTTPS and allow microphone access.');
		return;
	}
	if(!window.JsSIP) {
		webXcvrMessage('The local JsSIP library did not load. Check that js/jssip.min.js is installed.');
		return;
	}
	const config = window.webXcvrConfig || {};
	const username = config.username || '';
	const password = config.password || '';
	const port = Number(config.port);
	if(!username || !password || !Number.isInteger(port) || port < 1 || port > 65535) {
		webXcvrMessage('SIP settings are missing or invalid. Check the AllScan Cfgs page.');
		return;
	}
	const attempt = ++webXcvrAttempt;
	const host = window.location.hostname;
	const socket = new JsSIP.WebSocketInterface('wss://' + host + ':' + port + '/ws');
	webXcvrUa = new JsSIP.UA({
		sockets: [socket],
		uri: 'sip:' + username + '@' + host,
		authorization_user: username,
		password: password,
		register: true,
		session_timers: false
	});
	webXcvrElements.connect.disabled = true;
	webXcvrElements.connect.textContent = 'Connecting...';
	webXcvrMessage('Registering with Asterisk over WSS.');
	webXcvrUa.on('registered', () => {
		if(attempt !== webXcvrAttempt || !webXcvrUa)
			return;
		webXcvrMessage('SIP registration succeeded; calling local node.');
		webXcvrPlaceCall(attempt);
	});
	webXcvrUa.on('registrationFailed', event => {
		if(attempt === webXcvrAttempt && webXcvrUa)
			webXcvrDisconnect('SIP registration failed: ' + (event.cause || 'unknown cause') + '.');
	});
	webXcvrUa.on('newRTCSession', event => {
		if(event.originator !== 'local') {
			event.session.terminate();
			webXcvrMessage('Rejected an unexpected inbound SIP call.');
			return;
		}
		if(event.session !== webXcvrSession)
			webXcvrAttachSession(event.session, attempt);
	});
	webXcvrUa.on('disconnected', event => {
		if(attempt === webXcvrAttempt && webXcvrUa)
			webXcvrDisconnect('WSS disconnected' + (event && event.code ? ' (' + event.code + ')' : '') + '.');
	});
	try {
		webXcvrUa.start();
	} catch(error) {
		webXcvrDisconnect('Could not start SIP registration: ' + error.message);
	}
}

function webXcvrTogglePtt() {
	if(!webXcvrConnected || !webXcvrSession)
		return;
	const nextState = !webXcvrPttOn;
	try {
		webXcvrSession.sendDTMF(nextState ? '*99' : '#');
		webXcvrSetPtt(nextState);
		webXcvrMessage(nextState ? 'PTT keyed.' : 'PTT unkeyed.');
	} catch(error) {
		webXcvrMessage('Could not change PTT state: ' + error.message);
	}
}

if(webXcvrElements.connect && webXcvrElements.ptt) {
	webXcvrElements.connect.addEventListener('click', () => {
		if(webXcvrUa)
			webXcvrDisconnect('Disconnected.');
		else
			webXcvrConnect();
	});
	webXcvrElements.ptt.addEventListener('click', webXcvrTogglePtt);
	window.addEventListener('beforeunload', () => {
		if(webXcvrPttOn && webXcvrSession) {
			try {
				webXcvrSession.sendDTMF('#');
			} catch(error) {
				// The browser is closing, so there is no useful recovery action.
			}
		}
	});
}
