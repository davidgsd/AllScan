<?php
if(PHP_SAPI !== 'cli')
	exit("CLI only\n");

function webXcvrInstaller($webdir, $asdir) {
	if(!is_file('/etc/asterisk/rpt.conf')) {
		msg("WebXcvr setup skipped: ASL/Asterisk node configuration was not detected.");
		return;
	}
	msg("\nWebXcvr SIP/WebRTC configuration");
	msg("This configures one dedicated SIP account and a restricted local-node dialplan extension (701).");
	msg("ASL002 AppAuth is not configured by this wizard.");
	$pjsipConfig = @file_get_contents('/etc/asterisk/pjsip.conf') ?: '';
	$enabled = strpos($pjsipConfig, '#include /etc/asterisk/custom/allscan-webxcvr-pjsip.conf') !== false;
	msg("Managed WebXcvr configuration currently appears " . ($enabled ? 'enabled.' : 'not enabled.'));
	$choice = strtolower(trim(readline("Enter [e] to enable/check, [d] to disable, or [s] to skip: ")));
	if($choice === 'd') {
		webXcvrDisable($asdir);
		return;
	}
	if($choice !== 'e')
		return;

	$config = webXcvrReadConfig($asdir);
	if($config === false)
		return;
	$nodes = webXcvrNodes();
	if(!$nodes) {
		msg("Cannot configure WebXcvr: no numeric local node sections were found in /etc/asterisk/rpt.conf.");
		return;
	}
	$node = $nodes[0];
	if(count($nodes) > 1) {
		msg("Local node numbers: " . implode(', ', $nodes));
		$node = trim(readline("Which local node should extension 701 connect to? [$node]: ")) ?: $node;
		if(!in_array($node, $nodes, true)) {
			msg("Invalid node selection; WebXcvr setup cancelled.");
			return;
		}
	}
	$port = $config['port'];
	$portInput = trim(readline("SIP WebSocket/TLS port [$port]: "));
	if($portInput !== '') {
		if(!ctype_digit($portInput) || (int)$portInput < 1 || (int)$portInput > 65535) {
			msg("Invalid TCP port; WebXcvr setup cancelled.");
			return;
		}
		$port = (int)$portInput;
	}

	if($config['password'] !== '') {
		msg("An AllScan WebXcvr SIP password is already configured.");
		$passwordChoice = strtolower(trim(readline("Enter [k] to keep it, [a] to generate a new one, or [o] to enter your own: ")));
		if($passwordChoice === 'a')
			$password = webXcvrGeneratePassword();
		elseif($passwordChoice === 'o')
			$password = webXcvrReadOwnPassword();
		elseif($passwordChoice === 'k')
			$password = $config['password'];
		else {
			msg("WebXcvr setup cancelled.");
			return;
		}
	} else {
		$passwordChoice = strtolower(trim(readline("Create a SIP password [a]utomatically or enter your [o]wn? [a/o]: ")));
		if($passwordChoice === 'a' || $passwordChoice === '')
			$password = webXcvrGeneratePassword();
		elseif($passwordChoice === 'o')
			$password = webXcvrReadOwnPassword();
		else {
			msg("WebXcvr setup cancelled.");
			return;
		}
	}
	if($password === false) {
		msg("WebXcvr setup cancelled because no valid SIP password was provided.");
		return;
	}
	if(!preg_match('/^[A-Za-z0-9_-]{12,16}$/', $password)) {
		msg("The SIP password must contain 12-16 letters, numbers, underscores or hyphens.");
		return;
	}
	$username = trim(readline("SIP username [" . $config['username'] . "]: "));
	if($username === '')
		$username = $config['username'];
	if(!preg_match('/^[A-Za-z0-9_.-]{1,64}$/', $username) ||
		in_array(strtolower($username), ['allscan-webxcvr-auth', 'allscan-webxcvr-aor', 'allscan-webxcvr-wss'], true)) {
		msg("Invalid SIP username; use 1-64 letters, numbers, dots, underscores, or hyphens.");
		return;
	}
	$pjsipSections = parseAsteriskSections('/etc/asterisk/pjsip.conf');
	foreach([$username, 'allscan-webxcvr-wss', 'allscan-webxcvr-auth', 'allscan-webxcvr-aor'] as $section) {
		if(isset($pjsipSections[strtolower($section)])) {
			msg("PJSIP section [$section] already exists in pjsip.conf; choose a different SIP username or resolve the conflict.");
			return;
		}
	}

	$moduleList = webXcvrModules();
	$missingModules = [];
	foreach($moduleList as $module) {
		if(!is_file("/usr/lib/asterisk/modules/$module.so") &&
			!glob("/usr/lib/*/asterisk/modules/$module.so"))
			$missingModules[] = $module;
	}
	if($missingModules) {
		msg("Required Asterisk modules are missing: " . implode(', ', $missingModules));
		msg("Install the ASL3 Asterisk modules first; no Asterisk config was changed.");
		return;
	}

	if(!posix_getpwnam('asterisk') || !posix_getgrnam('asterisk')) {
		msg("Could not find the asterisk user/group; cannot configure certificate access.");
		return;
	}
	$host = gethostname() ?: 'localhost';
	$cert = webXcvrFindWebCertificate($host);
	$generateCert = !$cert;
	$usingManagedCert = false;
	$managedCert = [
		'cert' => '/etc/asterisk/keys/allscan-web-xcvr/fullchain.pem',
		'key' => '/etc/asterisk/keys/allscan-web-xcvr/privkey.pem'
	];
	if(!$cert && is_file($managedCert['cert']) && is_file($managedCert['key']) &&
		(webXcvrCertMatches($managedCert['cert'], $host) || webXcvrCertMatches($managedCert['cert'], $host . '.local')) &&
		webXcvrAsteriskCanRead($managedCert['cert']) && webXcvrAsteriskCanRead($managedCert['key'])) {
		$cert = $managedCert;
		$generateCert = false;
		$usingManagedCert = true;
		msg("Reusing the previously generated WebXcvr certificate: " . $cert['cert']);
	}
	if($cert) {
		if(!$usingManagedCert)
			msg("Found a matching readable web certificate: " . $cert['cert']);
	} else {
		msg("No matching web-server certificate readable by Asterisk was found.");
		if(file_exists($managedCert['cert']) || file_exists($managedCert['key'])) {
			msg("The managed certificate path already contains files that do not match this host. Move them aside before generating a replacement.");
			return;
		}
		$cert = $managedCert;
		msg("The installer can create a dedicated self-signed certificate for $host.");
		msg("Browsers on other devices will need to trust that certificate before WSS/microphone access works.");
		if(!askYes("Generate this certificate? [y/N]: ")) {
			msg("WebXcvr setup cancelled.");
			return;
		}
	}

	$baseFiles = [];
	$modulesCfg = @file_get_contents('/etc/asterisk/modules.conf');
	if($modulesCfg === false) {
		msg("Cannot read /etc/asterisk/modules.conf; WebXcvr setup cancelled.");
		return;
	}
	if(preg_match('/^\s*autoload\s*=\s*no\s*$/mi', $modulesCfg)) {
		$moduleContent = "[modules](+)\n";
		foreach($moduleList as $module)
			$moduleContent .= "load => $module.so\n";
		$baseFiles[] = webXcvrProposal('/etc/asterisk/modules.conf',
			'#include /etc/asterisk/custom/allscan-webxcvr-modules.conf',
			'/etc/asterisk/custom/allscan-webxcvr-modules.conf', $moduleContent,
			"loads the WebRTC/SIP, HTTP WebSocket, RTP, SRTP and SIP INFO-DTMF modules (autoload=no detected)",
			$modulesCfg, true);
	} else {
		msg("Asterisk module autoload is enabled; no modules.conf change is needed.");
	}

	$httpCfg = @file_get_contents('/etc/asterisk/http.conf');
	if($httpCfg === false)
		$httpCfg = '';
	$httpCfgExists = is_file('/etc/asterisk/http.conf');
	$httpSections = parseAsteriskSections('/etc/asterisk/http.conf');
	$existingTlsBind = $httpSections['general']['tlsbindaddr'] ?? '';
	if($existingTlsBind && !preg_match('/:' . preg_quote((string)$port, '/') . '$/', $existingTlsBind)) {
		msg("Asterisk HTTP TLS is already bound to '$existingTlsBind', not requested port $port.");
		msg("Resolve that port conflict before enabling WebXcvr; no changes were applied.");
		return;
	}
	$httpContent = (isset($httpSections['general']) ? "[general](+)\n" : "[general]\n")
		. "enabled = yes\n"
		. "tlsenable = yes\n"
		. "tlsbindaddr = " . ($existingTlsBind ?: "0.0.0.0:$port") . "\n"
		. "tlscertfile = " . $cert['cert'] . "\n"
		. "tlsprivatekey = " . $cert['key'] . "\n";
	$baseFiles[] = webXcvrProposal('/etc/asterisk/http.conf',
		'#include /etc/asterisk/custom/allscan-webxcvr-http.conf',
		'/etc/asterisk/custom/allscan-webxcvr-http.conf', $httpContent,
		"enables the HTTPS/WSS listener on TCP $port and sets the selected certificate",
		$httpCfg, $httpCfgExists);

	$pjsipContent = "[allscan-webxcvr-wss]\n"
		. "type = transport\n"
		. "protocol = wss\n"
		. "bind = 0.0.0.0\n\n"
		. "[$username]\n"
		. "type = endpoint\n"
		. "transport = allscan-webxcvr-wss\n"
		. "context = allscan-webxcvr\n"
		. "disallow = all\n"
		. "allow = ulaw\n"
		. "auth = allscan-webxcvr-auth\n"
		. "aors = $username\n"
		. "webrtc = yes\n"
		. "dtmf_mode = info\n"
		. "direct_media = no\n"
		. "identify_by = username,auth_username\n\n"
		. "[allscan-webxcvr-auth]\n"
		. "type = auth\n"
		. "auth_type = userpass\n"
		. "username = $username\n"
		. "password = $password\n\n"
		. "[$username]\n"
		. "type = aor\n"
		. "max_contacts = 1\n"
		. "remove_existing = yes\n";
	$baseFiles[] = webXcvrProposal('/etc/asterisk/pjsip.conf',
		'#include /etc/asterisk/custom/allscan-webxcvr-pjsip.conf',
		'/etc/asterisk/custom/allscan-webxcvr-pjsip.conf', $pjsipContent,
		"creates a dedicated SIP endpoint '$username' restricted to extension 701",
		@file_get_contents('/etc/asterisk/pjsip.conf') ?: '', true);

	$extensionsContent = "[allscan-webxcvr]\n"
		. "exten => 701,1,Answer()\n"
		. " same => n,Rpt($node,P)\n"
		. " same => n,Hangup()\n";
	$baseFiles[] = webXcvrProposal('/etc/asterisk/extensions.conf',
		'#include /etc/asterisk/custom/allscan-webxcvr-extensions.conf',
		'/etc/asterisk/custom/allscan-webxcvr-extensions.conf', $extensionsContent,
		"adds extension 701 routed only to local node $node",
		@file_get_contents('/etc/asterisk/extensions.conf') ?: '', true);

	foreach($baseFiles as $proposal) {
		if($proposal === false) {
			msg("Cannot prepare one or more Asterisk configuration proposals; no changes were applied.");
			return;
		}
	}
	$msg = "Review proposed changes. For each file, enter y to approve or anything else to cancel the entire setup:\n";
	foreach($baseFiles as $proposal) {
		if($proposal['baseChanged'])
			$msg .= "  " . $proposal['base'] . ": add include for " . $proposal['fragment'] . "\n";
		if($proposal['fragmentChanged']) {
			$content = $proposal['content'];
			if(strpos($proposal['fragment'], '-pjsip.conf') !== false)
				$content = preg_replace('/^password\s*=.*$/m', 'password = [SIP password stored in AllScan cfg]', $content);
			$msg .= "  " . $proposal['fragment'] . ": " . $proposal['description'] . "\n"
				. implode('', array_map(function($line) {
					return "      " . $line . NL;
				}, explode(NL, rtrim($content)))) ;
		}
	}
	msg(rtrim($msg));
	$approved = [];
	foreach($baseFiles as $proposal) {
		if($proposal['baseChanged'] &&
			!askYes("Approve adding the WebXcvr include to " . $proposal['base'] . "? [y/N]: ")) {
			msg("WebXcvr setup cancelled. No Asterisk config files have been changed.");
			return;
		}
		if($proposal['fragmentChanged'] &&
			!askYes("Approve creating/updating " . $proposal['fragment'] . "? [y/N]: ")) {
			msg("WebXcvr setup cancelled. No Asterisk config files have been changed.");
			return;
		}
		$approved[] = $proposal;
	}
	if($generateCert && !webXcvrGenerateCertificate($host, $cert)) {
		msg("Could not create the WebXcvr certificate; no Asterisk config files were changed.");
		return;
	}
	if(!webXcvrSaveAllScanConfig($webdir, $asdir, $username, $password, $port)) {
		msg("Could not save the SIP settings to AllScan's config database; no Asterisk config files were changed.");
		return;
	}

	$customDir = '/etc/asterisk/custom';
	$createdCustomDir = !is_dir($customDir);
	if($createdCustomDir && !mkdir($customDir, 0750, true)) {
		$restored = webXcvrSaveAllScanConfig($webdir, $asdir, $config['username'], $config['password'], $config['port']);
		if(!$restored)
			msg("Could not restore previous AllScan SIP settings.");
		msg("Could not create $customDir.");
		return;
	}
	if($createdCustomDir && !webXcvrSetConfigOwnership($customDir)) {
		$restored = webXcvrSaveAllScanConfig($webdir, $asdir, $config['username'], $config['password'], $config['port']);
		if(!$restored)
			msg("Could not restore previous AllScan SIP settings.");
		msg("Could not set secure ownership on $customDir; no Asterisk config was written.");
		return;
	}
	$originalConfigFiles = [];
	foreach($approved as $proposal) {
		foreach(['fragment', 'base'] as $kind) {
			if(!$proposal[$kind . 'Changed'])
				continue;
			$path = $proposal[$kind];
			if(is_file($path)) {
				$content = file_get_contents($path);
				if($content === false) {
					msg("Cannot read $path for rollback; no Asterisk config was changed.");
					if(!webXcvrSaveAllScanConfig($webdir, $asdir, $config['username'], $config['password'], $config['port']))
						msg("Could not restore previous AllScan SIP settings.");
					return;
				}
				$originalConfigFiles[$path] = $content;
			} else
				$originalConfigFiles[$path] = false;
		}
	}
	$writeFailed = false;
	foreach($approved as $proposal) {
		if($proposal['fragmentChanged'] && !webXcvrWriteConfig($proposal['fragment'], $proposal['content'])) {
			$writeFailed = true;
			break;
		}
	}
	if(!$writeFailed) {
		foreach($approved as $proposal) {
			if(!$proposal['baseChanged'])
				continue;
			if(!webXcvrWriteConfig($proposal['base'], $proposal['includeContent'])) {
				$writeFailed = true;
				break;
			}
		}
	}
	if($writeFailed) {
		webXcvrRestoreConfigFiles($originalConfigFiles);
		if(!webXcvrSaveAllScanConfig($webdir, $asdir, $config['username'], $config['password'], $config['port']))
			msg("Could not restore previous AllScan SIP settings.");
		msg("A configuration write failed. Previous configuration files were restored where possible.");
		return;
	}
	msg("WebXcvr files and AllScan settings were written.");

	webXcvrFirewall($port);
	msg("Asterisk must reload the configs; its WSS transport and HTTP TLS settings may require a restart.");
	if(askYes("Restart Asterisk now? This will disconnect active radio/node links. [y/N]: ")) {
		if(!passthruCmd("asterisk -rx 'core restart now'"))
			msg("Asterisk restart failed; inspect the service and logs.");
	} else {
		msg("Restart Asterisk during a maintenance window, then verify 'pjsip show transports' and 'pjsip show endpoint $username'.");
	}
}

function webXcvrDisable($asdir) {
	$config = webXcvrReadConfig($asdir);
	if($config === false)
		return;
	$files = [
		'/etc/asterisk/modules.conf' => '/etc/asterisk/custom/allscan-webxcvr-modules.conf',
		'/etc/asterisk/http.conf' => '/etc/asterisk/custom/allscan-webxcvr-http.conf',
		'/etc/asterisk/pjsip.conf' => '/etc/asterisk/custom/allscan-webxcvr-pjsip.conf',
		'/etc/asterisk/extensions.conf' => '/etc/asterisk/custom/allscan-webxcvr-extensions.conf'
	];
	$changes = [];
	foreach($files as $base => $fragment) {
		$content = @file_get_contents($base);
		if($content === false)
			continue;
		$include = '#include ' . $fragment;
		if(strpos($content, $include) !== false)
			$changes[] = ['base' => $base, 'fragment' => $fragment, 'content' => str_replace($include . "\n", '', $content)];
	}
	if(!$changes) {
		msg("No managed WebXcvr configuration was found.");
		return;
	}
	foreach($changes as $change) {
		if(!askYes("Remove the WebXcvr include from " . $change['base'] . "? [y/N]: ")) {
			msg("Disable cancelled; no files were changed.");
			return;
		}
		if(is_file($change['fragment']) &&
			!askYes("Clear the managed settings in " . $change['fragment'] . "? [y/N]: ")) {
			msg("Disable cancelled; no files were changed.");
			return;
		}
	}
	$originalFiles = [];
	foreach($changes as $change) {
		$baseContent = file_get_contents($change['base']);
		if($baseContent === false) {
			msg("Cannot read " . $change['base'] . "; disable cancelled without changes.");
			return;
		}
		$originalFiles[$change['base']] = $baseContent;
		if(is_file($change['fragment'])) {
			$fragmentContent = file_get_contents($change['fragment']);
			if($fragmentContent === false) {
				msg("Cannot read " . $change['fragment'] . "; disable cancelled without changes.");
				return;
			}
			$originalFiles[$change['fragment']] = $fragmentContent;
		}
	}
	foreach($changes as $change) {
		if(!webXcvrWriteConfig($change['base'], $change['content']) ||
			(is_file($change['fragment']) && !webXcvrWriteConfig($change['fragment'], ''))) {
			webXcvrRestoreConfigFiles($originalFiles);
			msg("Disable failed; previous configuration files were restored where possible.");
			return;
		}
	}
	msg("Managed WebXcvr includes were removed. Configuration backups were retained.");
	if(webXcvrSaveAllScanConfig(dirname(__DIR__), $asdir, $config['username'], '', $config['port']))
		msg("The AllScan SIP password was cleared. Any generated certificate was retained.");
	else
		msg("Could not clear the stored AllScan SIP password; remove it from the cfg settings manually.");
	msg("Firewall rules were left in place because they may also serve other applications. Remove them manually only if no other service needs them.");
	if(askYes("Restart Asterisk now to apply disable? Active links will disconnect. [y/N]: "))
		passthruCmd("asterisk -rx 'core restart now'");
}

function webXcvrNodes() {
	$sections = parseAsteriskSections('/etc/asterisk/rpt.conf');
	$nodes = array_filter(array_keys($sections), function($section) use ($sections) {
		return preg_match('/^[0-9]{1,8}$/', $section) === 1 &&
			(!isset($sections[$section]['disable']) ||
				!in_array(strtolower($sections[$section]['disable']), ['yes', 'true', '1'], true));
	});
	return array_values(array_map('strval', $nodes));
}

function webXcvrReadConfig($asdir='allscan') {
	$config = ['username' => 'allscan-webxcvr', 'password' => '', 'port' => 8089];
	$dbFile = '/etc/allscan/' . $asdir . '.db';
	if(!is_file($dbFile) || !class_exists('SQLite3'))
		return $config;
	require_once(__DIR__ . '/../include/DB.php');
	$db = new DB($dbFile);
	$rows = $db->getRecords('cfg', 'cfg_id IN (15,16,17)');
	if($db->error) {
		msg("Cannot read WebXcvr settings from AllScan's config database: " . $db->error);
		return false;
	}
	foreach($rows ?? [] as $row) {
		if($row->cfg_id == 15)
			$config['username'] = $row->val;
		elseif($row->cfg_id == 16)
			$config['password'] = $row->val;
		elseif($row->cfg_id == 17 && ctype_digit((string)$row->val))
			$config['port'] = (int)$row->val;
	}
	return $config;
}

function webXcvrSaveAllScanConfig($webdir, $asdir, $username, $password, $port) {
	global $group;
	if(!class_exists('SQLite3')) {
		msg("PHP SQLite3 is unavailable; cannot save the SIP credentials.");
		return false;
	}
	require_once(__DIR__ . '/../include/DB.php');
	$dbFile = '/etc/allscan/' . $asdir . '.db';
	$newDb = !file_exists($dbFile);
	$db = new DB($dbFile);
	$tables = $db->getTableList();
	if($db->error) {
		msg("Cannot open AllScan's config database: " . $db->error);
		return false;
	}
	if($newDb && (!isset($group) || !chgrp($dbFile, $group) || !chmod($dbFile, 0664))) {
		msg("Cannot set web-server access to the new config database: $dbFile");
		return false;
	}
	if(!in_array('cfg', $tables ?? [], true) &&
		!$db->exec('CREATE TABLE cfg (cfg_id INTEGER PRIMARY KEY, val TEXT NOT NULL, updated INTEGER NOT NULL)')) {
		msg("Cannot create the AllScan cfg table: " . $db->error);
		return false;
	}
	if(!$db->exec('BEGIN IMMEDIATE')) {
		msg("Cannot start a config database transaction: " . $db->error);
		return false;
	}
	foreach([15 => $username, 16 => $password, 17 => (string)$port] as $id => $value) {
		$row = $db->getRecord('cfg', "cfg_id=$id");
		if($db->error) {
			$db->exec('ROLLBACK');
			msg("Cannot read the AllScan config database: " . $db->error);
			return false;
		}
		if($row) {
			$result = $db->updateRow('cfg', ['cfg_id', 'val', 'updated'], [$id, $value, time()], "cfg_id=$id");
		} else {
			$result = $db->insertRow('cfg', ['cfg_id', 'val', 'updated'], [$id, $value, time()]);
		}
		if($result === null || $db->error) {
			$db->exec('ROLLBACK');
			msg("Cannot save WebXcvr settings in AllScan's config database; transaction rolled back.");
			return false;
		}
	}
	if(!$db->exec('COMMIT')) {
		$db->exec('ROLLBACK');
		msg("Cannot commit WebXcvr settings in AllScan's config database: " . $db->error);
		return false;
	}
	msg("Saved SIP username, password and port in " . $dbFile . " for the AllScan instance.");
	return true;
}

function webXcvrRestoreConfigFiles($originalFiles) {
	foreach($originalFiles as $path => $content) {
		if($content === false) {
			if(is_file($path) && !unlink($path))
				msg("Could not remove newly created config file during rollback: $path");
		} elseif(!webXcvrWriteConfig($path, $content)) {
			msg("Could not restore original config file during rollback: $path");
		}
	}
}

function webXcvrGeneratePassword() {
	$alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_';
	$password = '';
	for($i = 0; $i < 16; $i++)
		$password .= $alphabet[random_int(0, strlen($alphabet) - 1)];
	msg("Generated a random 16-character SIP password.");
	return $password;
}

function webXcvrReadOwnPassword() {
	$password = webXcvrReadHidden("Enter SIP password (12-16 chars, letters/numbers/underscore/hyphen only): ");
	$confirm = webXcvrReadHidden("Confirm SIP password: ");
	if(!is_string($password) || !hash_equals($password, (string)$confirm) ||
		!preg_match('/^[A-Za-z0-9_-]{12,16}$/', $password)) {
		msg("Passwords must match and contain 12-16 letters, numbers, underscores or hyphens.");
		return false;
	}
	return $password;
}

function webXcvrReadHidden($prompt) {
	if(function_exists('shell_exec') && function_exists('posix_isatty') && posix_isatty(STDIN)) {
		shell_exec('stty -echo');
		echo $prompt;
		$value = fgets(STDIN);
		shell_exec('stty echo');
		echo NL;
		return $value === false ? false : rtrim($value, "\r\n");
	}
	msg("Warning: no interactive terminal detected; the SIP password input may be visible.");
	return readline($prompt);
}

function webXcvrModules() {
	return [
		'res_sorcery_config', 'res_sorcery_memory', 'res_sorcery_astdb', 'res_pjproject',
		'res_pjsip', 'res_pjsip_session', 'res_pjsip_pubsub', 'res_pjsip_transport_websocket',
		'res_pjsip_authenticator_digest', 'res_pjsip_registrar', 'res_pjsip_endpoint_identifier_user',
		'res_pjsip_sdp_rtp', 'res_pjsip_dtmf_info', 'chan_pjsip', 'res_http_websocket',
		'res_rtp_asterisk', 'res_srtp'
	];
}

function webXcvrFindWebCertificate($host) {
	$configFiles = array_merge(
		glob('/etc/apache2/sites-enabled/*') ?: [],
		glob('/etc/lighttpd/conf-enabled/*') ?: []
	);
	foreach($configFiles as $file) {
		if(!is_readable($file))
			continue;
		$content = file_get_contents($file);
		if(preg_match('/SSLCertificateFile\s+([^\s#]+)/i', $content, $certMatch) &&
			preg_match('/SSLCertificateKeyFile\s+([^\s#]+)/i', $content, $keyMatch)) {
			$cert = $certMatch[1];
			$key = $keyMatch[1];
		} elseif(preg_match('/^\s*ssl\.pemfile\s*=\s*["\']?([^"\';\s]+)["\']?/mi', $content, $certMatch)) {
			$cert = $certMatch[1];
			if(preg_match('/^\s*ssl\.privkey\s*=\s*["\']?([^"\';\s]+)["\']?/mi', $content, $keyMatch))
				$key = $keyMatch[1];
			else
				$key = $cert;
		} else
			continue;
		$matchesHost = webXcvrCertMatches($cert, $host) || webXcvrCertMatches($cert, $host . '.local');
		if(!is_file($cert) || !is_file($key) || !$matchesHost ||
			!webXcvrAsteriskCanRead($key))
			continue;
		return ['cert' => $cert, 'key' => $key];
	}
	return false;
}

function webXcvrCertMatches($cert, $host) {
	$cmd = 'openssl x509 -in ' . escapeshellarg($cert) . ' -noout -checkhost ' . escapeshellarg($host) . ' 2>/dev/null';
	exec($cmd, $output, $status);
	return $status === 0 && strpos(implode("\n", $output), 'does match certificate') !== false;
}

function webXcvrAsteriskCanRead($path) {
	exec('runuser -u asterisk -- test -r ' . escapeshellarg($path) . ' 2>/dev/null', $output, $status);
	return $status === 0;
}

function webXcvrGenerateCertificate($host, $cert) {
	$dir = dirname($cert['cert']);
	if(file_exists($cert['cert']) || file_exists($cert['key'])) {
		msg("Refusing to overwrite an existing WebXcvr certificate or key.");
		return false;
	}
	if(!is_dir($dir) && !mkdir($dir, 0750, true)) {
		msg("Could not create certificate directory $dir.");
		return false;
	}
	$ips = trim(shell_exec('hostname -I 2>/dev/null') ?? '');
	$san = 'DNS:' . $host . ',DNS:' . $host . '.local';
	foreach(preg_split('/\s+/', $ips) as $ip)
		if(filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4))
			$san .= ',IP:' . $ip;
	$command = 'openssl req -x509 -nodes -newkey rsa:2048 -days 825 -keyout '
		. escapeshellarg($cert['key']) . ' -out ' . escapeshellarg($cert['cert'])
		. ' -subj ' . escapeshellarg('/CN=' . $host)
		. ' -addext ' . escapeshellarg('subjectAltName=' . $san) . ' 2>&1';
	exec($command, $output, $status);
	if($status !== 0) {
		msg("OpenSSL certificate generation failed: " . implode(NL, $output));
		return false;
	}
	$secured = chown($dir, 'root') && chgrp($dir, 'asterisk') && chmod($dir, 0750) &&
		chown($cert['key'], 'root') && chgrp($cert['key'], 'asterisk') && chmod($cert['key'], 0640) &&
		chown($cert['cert'], 'root') && chgrp($cert['cert'], 'asterisk') && chmod($cert['cert'], 0640);
	return $secured && webXcvrAsteriskCanRead($cert['key']) &&
		webXcvrAsteriskCanRead($cert['cert']);
}

function webXcvrProposal($base, $include, $fragment, $content, $description, $baseContent, $required) {
	if(!is_file($base) && $required) {
		msg("Required Asterisk config file not found: $base");
		return false;
	}
	$includeContent = rtrim((string)$baseContent);
	if(strpos($includeContent, $include) === false)
		$includeContent .= ($includeContent === '' ? '' : NL) . $include . NL;
	else
		$includeContent = (string)$baseContent;
	$includeContent = rtrim($includeContent) . NL;
	$existing = @file_get_contents($fragment);
	if($existing === $content && $includeContent === $baseContent)
		msg("$base: already includes the managed WebXcvr settings.");
	return [
		'base' => $base,
		'fragment' => $fragment,
		'content' => $content,
		'includeContent' => $includeContent,
		'description' => $description,
		'baseChanged' => $includeContent !== $baseContent,
		'fragmentChanged' => $existing !== $content
	];
}

function webXcvrWriteConfig($path, $content) {
	if(is_file($path) && file_get_contents($path) === $content)
		return true;
	if(is_link($path) || (file_exists($path) && !is_file($path))) {
		msg("Refusing to replace a symlink or non-file config path: $path");
		return false;
	}
	if(file_exists($path)) {
		$backup = $path . '.allscan.' . date('Ymd-His') . '.' . bin2hex(random_bytes(6)) . '.bak';
		if(!copy($path, $backup)) {
			msg("Could not back up $path; refusing to overwrite it.");
			return false;
		}
		if(str_starts_with($path, '/etc/asterisk/custom/')) {
			if(!chown($backup, 'root') || !chgrp($backup, 'asterisk') || !chmod($backup, 0640)) {
				unlink($backup);
				msg("Could not secure backup of $path; refusing to overwrite it.");
				return false;
			}
		}
		msg("Backup created: $backup");
	}
	$tmp = $path . '.allscan-tmp-' . bin2hex(random_bytes(6));
	if(file_put_contents($tmp, $content, LOCK_EX) === false) {
		@unlink($tmp);
		msg("Could not write $path.");
		return false;
	}
	if(str_starts_with($path, '/etc/asterisk/custom/')) {
		$secured = chown($tmp, 'root') && chgrp($tmp, 'asterisk') && chmod($tmp, 0640);
	} else {
		$mode = is_file($path) ? fileperms($path) & 0777 : 0640;
		$owner = is_file($path) ? fileowner($path) : fileowner('/etc/asterisk');
		$group = is_file($path) ? filegroup($path) : filegroup('/etc/asterisk');
		$secured = chmod($tmp, $mode) && chown($tmp, $owner) && chgrp($tmp, $group);
	}
	if(!$secured || !rename($tmp, $path)) {
		@unlink($tmp);
		msg("Could not set ownership/permissions or replace $path.");
		return false;
	}
	msg("Updated $path.");
	return true;
}

function webXcvrSetConfigOwnership($path) {
	if(!file_exists($path))
		return false;
	return chown($path, 'root') && chgrp($path, 'asterisk') &&
		chmod($path, is_dir($path) ? 0750 : 0640);
}

function webXcvrFirewall($port) {
	$rtp = parseAsteriskSections('/etc/asterisk/rtp.conf')['general'] ?? [];
	$rtpStart = isset($rtp['rtpstart']) && ctype_digit($rtp['rtpstart']) ? (int)$rtp['rtpstart'] : 10000;
	$rtpEnd = isset($rtp['rtpend']) && ctype_digit($rtp['rtpend']) ? (int)$rtp['rtpend'] : 20000;
	msg("For other devices to connect, allow TCP $port (SIP/WSS) and UDP $rtpStart-$rtpEnd (WebRTC audio) through the node firewall.");
	msg("For use from outside the LAN, also forward those TCP/UDP ports to this node in the router.");
	if(trim(shell_exec('command -v firewall-cmd 2>/dev/null') ?? '') !== '') {
		if(!askYes("Permanently open these ports in firewalld? [y/N]: "))
			return;
		$activeZones = shell_exec('firewall-cmd --get-active-zones 2>/dev/null') ?? '';
		$zones = [];
		foreach(preg_split('/\R/', $activeZones) as $line)
			if(preg_match('/^([A-Za-z0-9_-]+)$/', trim($line), $matches))
				$zones[] = $matches[1];
		if(!$zones) {
			$defaultZone = trim(shell_exec('firewall-cmd --get-default-zone 2>/dev/null') ?? '');
			if($defaultZone !== '')
				$zones[] = $defaultZone;
		}
		$success = true;
		foreach(array_unique($zones) as $zone) {
			$zoneArg = '--zone=' . escapeshellarg($zone) . ' ';
			$success = passthruCmd("firewall-cmd $zoneArg--permanent --add-port=$port/tcp") && $success;
			$success = passthruCmd("firewall-cmd $zoneArg--permanent --add-port=$rtpStart-$rtpEnd/udp") && $success;
		}
		if(!$zones)
			msg("Could not determine a firewalld active/default zone; no firewall rules were changed.");
		elseif(!$success)
			msg("One or more firewalld port rules failed; inspect the firewall before connecting.");
		elseif(passthruCmd("firewall-cmd --reload"))
			msg("Permanent firewalld rules were reloaded.");
		else
			msg("firewalld reload failed; the permanent rules may not be active yet.");
	} elseif(trim(shell_exec('command -v ufw 2>/dev/null') ?? '') !== '') {
		if(!askYes("Permanently open these ports in UFW? [y/N]: "))
			return;
		passthruCmd("ufw allow $port/tcp");
		passthruCmd("ufw allow $rtpStart:$rtpEnd/udp");
	} else {
		msg("No supported firewall utility detected. Check firewall rules manually; none were changed.");
	}
}
