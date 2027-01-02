'use strict';

const testElements = {
	wsUrl: document.getElementById('wsUrl'),
	sipDomain: document.getElementById('sipDomain'),
	sipUser: document.getElementById('sipUser'),
	sipPassword: document.getElementById('sipPassword'),
	registerButton: document.getElementById('registerButton'),
	callButton: document.getElementById('callButton'),
	nodeCallButton: document.getElementById('nodeCallButton'),
	pttButton: document.getElementById('pttButton'),
	hangupButton: document.getElementById('hangupButton'),
	unregisterButton: document.getElementById('unregisterButton'),
	remoteAudio: document.getElementById('remoteAudio'),
	log: document.getElementById('log')
};

let testUa = null;
let testSession = null;
let testRegistered = false;
let testPendingCallType = null;
let testCallType = null;
let testPttOn = false;

function testLog(message) {
	const time = new Date().toLocaleTimeString();
	testElements.log.textContent += `[${time}] ${message}\n`;
	testElements.log.scrollTop = testElements.log.scrollHeight;
}

function testAttachSession(session, callType) {
	testSession = session;
	testCallType = callType;
	testElements.hangupButton.disabled = false;

	const peerConnection = session.connection;
	if(!peerConnection) {
		testLog('Media connection is not available.');
		return;
	}
	peerConnection.addEventListener('track', trackEvent => {
		if(trackEvent.track.kind !== 'audio')
			return;
		const stream = trackEvent.streams[0] || new MediaStream([trackEvent.track]);
		testElements.remoteAudio.srcObject = stream;
		testElements.remoteAudio.play().catch(() => testLog('Use the audio player to start playback.'));
	});

	session.on('progress', () => testLog('Call is ringing.'));
	session.on('accepted', () => testLog('Call accepted.'));
	session.on('confirmed', () => {
		testLog(callType === 'node'
			? 'Call established to local ASL node; PTT is off.'
			: 'Call established; speak to test the echo.');
		testElements.pttButton.disabled = callType !== 'node';
	});
	session.on('ended', () => testClearSession('Call ended.'));
	session.on('failed', event => testClearSession(`Call failed: ${event.cause || 'unknown cause'}.`));
}

function testClearSession(message) {
	testSession = null;
	testCallType = null;
	testPendingCallType = null;
	testElements.callButton.disabled = !testRegistered;
	testElements.nodeCallButton.disabled = !testRegistered;
	testSetPtt(false);
	testElements.hangupButton.disabled = true;
	testElements.pttButton.disabled = true;
	testElements.remoteAudio.srcObject = null;
	testLog(message);
}

function testSetPtt(enabled) {
	testPttOn = enabled;
	testElements.pttButton.textContent = enabled ? 'PTT ON' : 'PTT OFF';
	testElements.pttButton.setAttribute('aria-pressed', enabled ? 'true' : 'false');
	testElements.pttButton.classList.toggle('ptt-on', enabled);
}

function testRegister() {
	if(!window.JsSIP) {
		testLog('Local JsSIP library not found. Install it in the parent js directory.');
		return;
	}

	const wsUrl = testElements.wsUrl.value.trim();
	const domain = testElements.sipDomain.value.trim();
	const username = testElements.sipUser.value.trim();
	const password = testElements.sipPassword.value;
	if(!wsUrl.startsWith('wss://') || !domain || !username || !password) {
		testLog('Enter a WSS URL, SIP domain, username, and temporary test password.');
		return;
	}

	const socket = new JsSIP.WebSocketInterface(wsUrl);
	testUa = new JsSIP.UA({
		sockets: [socket],
		uri: `sip:${username}@${domain}`,
		authorization_user: username,
		password: password,
		register: true,
		session_timers: false
	});
	testElements.sipPassword.value = '';
	testElements.registerButton.disabled = true;
	testElements.unregisterButton.disabled = false;

	testUa.on('connected', () => testLog('WSS connected.'));
	testUa.on('disconnected', event => {
		testLog(`WSS disconnected${event && event.code ? ` (${event.code})` : ''}.`);
		testElements.callButton.disabled = true;
		testElements.nodeCallButton.disabled = true;
	});
	testUa.on('registered', () => {
		testRegistered = true;
		testLog('SIP registration successful.');
		testElements.callButton.disabled = false;
		testElements.nodeCallButton.disabled = false;
	});
	testUa.on('registrationFailed', event => {
		testRegistered = false;
		testLog(`SIP registration failed: ${event.cause || 'unknown cause'}.`);
		testElements.registerButton.disabled = false;
		testElements.unregisterButton.disabled = true;
		testElements.nodeCallButton.disabled = true;
		testUa.stop();
		testUa = null;
	});
	testUa.on('unregistered', () => {
		testRegistered = false;
		testElements.callButton.disabled = true;
		testElements.nodeCallButton.disabled = true;
	});
	testUa.on('newRTCSession', event => {
		if(event.originator !== 'local') {
			event.session.terminate();
			testLog('Rejected unexpected inbound test call.');
			return;
		}
		testAttachSession(event.session, testPendingCallType);
		testPendingCallType = null;
	});
	testUa.start();
	testLog('Starting SIP registration.');
}

function testCall(extension, label, callType) {
	if(!testUa || !testRegistered || testSession)
		return;
	if(!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
		testLog('Microphone capture is unavailable; open this page over HTTPS.');
		return;
	}

	testElements.callButton.disabled = true;
	testElements.nodeCallButton.disabled = true;
	testPendingCallType = callType;
	testLog(`Calling ${label}; allow microphone access if prompted.`);
	try {
		testUa.call(`sip:${extension}@${testElements.sipDomain.value.trim()}`, {
			mediaConstraints: {audio: true, video: false},
			pcConfig: {iceServers: []}
		});
	} catch(error) {
		testElements.callButton.disabled = false;
		testElements.nodeCallButton.disabled = false;
		testPendingCallType = null;
		testLog(`Could not start call: ${error.message}`);
	}
}

function testTogglePtt() {
	if(!testSession || testCallType !== 'node' || testSession.isEnded())
		return;
	const nextState = !testPttOn;
	try {
		testSession.sendDTMF(nextState ? '*99' : '#');
		testSetPtt(nextState);
		testLog(nextState ? 'PTT enabled.' : 'PTT disabled.');
	} catch(error) {
		testLog(`Could not change PTT state: ${error.message}`);
	}
}

function testHangup() {
	if(testSession) {
		if(testPttOn) {
			try {
				testSession.sendDTMF('#');
			} catch(error) {
				testLog(`Could not send PTT unkey before hangup: ${error.message}`);
			}
			testSetPtt(false);
		}
		testSession.terminate();
	}
}

function testUnregister() {
	testHangup();
	if(testUa) {
		testUa.stop();
		testUa = null;
	}
	testRegistered = false;
	testPendingCallType = null;
	testElements.callButton.disabled = true;
	testElements.nodeCallButton.disabled = true;
	testElements.hangupButton.disabled = true;
	testElements.pttButton.disabled = true;
	testSetPtt(false);
	testElements.registerButton.disabled = false;
	testElements.unregisterButton.disabled = true;
	testLog('SIP client stopped.');
}

testElements.registerButton.addEventListener('click', testRegister);
testElements.callButton.addEventListener('click', () => testCall('700', 'echo extension 700', 'echo'));
testElements.nodeCallButton.addEventListener('click', () => testCall('701', 'local ASL node extension 701', 'node'));
testElements.pttButton.addEventListener('click', testTogglePtt);
testElements.hangupButton.addEventListener('click', testHangup);
testElements.unregisterButton.addEventListener('click', testUnregister);
