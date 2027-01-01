<?php
require_once('../include/apiInit.php');

// The response must always be a single JSON object or the client's stats scan will be disrupted, so PHP warnings
// are not displayed (they are still logged) and any uncaught error is reported as a stats message instead
ini_set('display_errors', '0');
set_exception_handler(function($e) {
	sendData(['status' => 'ASL stats error: ' . $e->getMessage(), 'retcode' => 0], 'stats');
	exit();
});

if(!readOk()) {
	sendData(['status' => 'Insufficient user permission']);
	exit();
}

define('MAX_STATS_NODES', 100); // Max nodes the ASL multi-node stats API accepts in one request. Stats for any more are not requested
define('STATS_ACTIVE_SECS', 600); // Multi-node stats have no registration status. Active = stats updated this recently

// Filter and validate user input. 'node' requests one node's stats, 'nodes' (a comma-separated list) requests the
// stats of all the nodes in one ASL API request
if((!isset($_POST['node']) || !$_POST['node']) && (!isset($_POST['nodes']) || !$_POST['nodes'])) {
	sendData(['status' => 'No node(s) specified']);
	exit();
}
$multi = false;
if(isset($_POST['node']) && $_POST['node']) {
	$node = trim(strip_tags($_POST['node']));
	$nodes = [$node];
} else {
	$nodes = trim(strip_tags($_POST['nodes']));
	$nodes = explode(',', $nodes);
	$multi = true;
}
foreach($nodes as $n) {
	if(!validDbID($n)) {
		sendData(['status' => "Invalid node '$n' specified in nodes list"]);
		exit();
	}
}
$time = time();

if($multi) {
	multiNodeStats($nodes, $time);
	exit();
}

// Request one node at a time
foreach($nodes as $n) {
	if($n < 2000 || $n >= 3000000) {
		sendData(['status' => "Node $n not a public node"], 'stats');
		continue;
	}
	$error = '';
	$retcode = 0;
	// $url = "http://stats.allstarlink.org/api/stats/$n";
	$url = "https://api.allstarlink.org/v1/stats/$n";
	$data = doWebRequest($url, null, $error, $retcode);
	if(!$data) {
		sendData(['status' => "ASL stats $error", 'node' => $n, 'retcode' => $retcode], 'stats');
		break;
	}
	$resp = json_decode($data);
	if(!is_object($resp)) {
		sendData(['status' => 'ASL stats invalid response', 'node' => $n, 'retcode' => 0], 'stats');
		break;
	}
	$s = parseStats($resp, $time);
	// $dbg = htmlspecialchars(varDump($s, true));
	$s = finishStats($s, $n, $time);
	// Data structure: event=stats; status=LogMsg; stats=statsStruct
	$a = ['status' => statsMsg($s), 'stats' => $s];
	if(isset($dbg))
		$a['debug'] = $dbg;
	sendData($a, 'stats');
}

exit();

// Request the stats of all the nodes with one API request, and send them all in one response.
// Data structure: event=stats; status=LogMsg; statsList=array of each node's statsStruct
function multiNodeStats($nodes, $time) {
	$list = [];
	foreach($nodes as $n) {
		if($n >= 2000 && $n < 3000000)
			$list[(int)$n] = (int)$n;
	}
	$list = array_slice(array_values($list), 0, MAX_STATS_NODES);
	if(!count($list)) {
		sendData(['status' => 'No public nodes to request stats for', 'retcode' => 0], 'stats');
		return;
	}
	$error = '';
	$retcode = 0;
	$url = 'https://api.allstarlink.org/v1/stats/multi-nodes';
	$data = doWebRequest($url, null, $error, $retcode, json_encode(['nodes' => $list]));
	if(!$data) {
		sendData(['status' => "ASL stats $error", 'retcode' => $retcode], 'stats');
		return;
	}
	$resp = json_decode($data);
	if(!is_object($resp) || !isset($resp->nodes)) {
		sendData(['status' => 'ASL stats invalid response', 'retcode' => 0], 'stats');
		return;
	}
	$respNodes = is_object($resp->nodes) ? $resp->nodes : new stdClass();
	$statsList = [];
	$found = 0;
	foreach($list as $n) {
		$nd = $respNodes->{(string)$n} ?? null;
		if(is_object($nd)) {
			$s = parseMultiStats($nd, $time);
			if(isset($s->node))
				$found++;
		} else {
			$s = new stdClass();
		}
		$statsList[] = finishStats($s, $n, $time);
	}
	$a = ['status' => "Stats retrieved for $found of " . count($list) . ' nodes', 'statsList' => $statsList];
	// $a['debug'] = htmlspecialchars(varDump($statsList[0], true));
	sendData($a, 'stats');
}

// Fill in a node's stats if the API had none, and add the time since the node last keyed in readable form
function finishStats($s, $n, $time) {
	if(!isset($s->node)) {
		$s->node = $n;
		$s->active = $s->keyed = $s->uptime = $s->txtime = $s->keyups = $s->kerchunks = $s->txperday = $s->lastkeyup = 0;
		$s->busyPct = $s->linkCnt = $s->avgTx = $s->ktf = '-';
		$s->keytime = null;
		$s->wt = $s->wt ?? 0;
	}
	$kt = $s->lastkeyup ? max($time - $s->lastkeyup, 0) : $s->keytime;
	$s->ktf = secsToTimeUnits($kt);
	return $s;
}

function statsMsg($s) {
	$t = $s->timeAgo ?? '-';
	$uph = round($s->uptime/3600) . 'h';
	$txh = round($s->txtime/3600) . 'h';
	return "$s->node Act=$s->active $t $uph Tx=$s->keyed $txh $s->keyups/$s->kerchunks $s->txperday/d {$s->avgTx}s "
		. "Rx%=$s->busyPct last=$s->ktf LCnt=$s->linkCnt WT=$s->wt";
}

function parseStats($resp, $time) {
	$s = new stdClass();
	$s->active = $s->wt = '0';
	if(isset($resp->stats)) {
		$stats = $resp->stats;
		$s->node = $stats->node;
		$s->lastkeyup = $stats->lastkeyup ?? 0;
		$data = $stats->data;
		parseStatsData($s, $data, _count($data->links), $time);
		unset($data->linkedNodes);
		$s->updated = strtotime($stats->updated_at);
		unset($stats->user_node);
	}
	if(isset($resp->node)) {
		$node = $resp->node;
		$s->regtime = max($node->regseconds, $node->reg6seconds);
		$s->status = $node->Status;
		if(isset($s->status))
			$s->active = ($s->status === 'Active') ? '1' : '0';
		else
			$s->active = ($time - $s->regtime <= 600) ? '1' : '0';
		$s->wt = $node->access_webtransceiver;
	}
	return $s;
}

// Parse one node's entry in a multi-node response. Its stats have the same fields as the single node response,
// except there is a link count rather than a links list, and the node's registration status is not included, so a
// node is active if it has a stats struct (null if it isn't reporting stats) that was updated recently
function parseMultiStats($nd, $time) {
	$s = new stdClass();
	$s->active = $s->wt = '0';
	$st = $nd->stats ?? null;
	if(is_object($st)) {
		$s->node = $nd->node;
		$s->lastkeyup = $st->lastkeyup ?? 0;
		parseStatsData($s, $st, $st->link_count ?? 0, $time);
		$s->updated = strtotime($st->updated_at ?? '');
		$s->active = ($s->updated && $time - $s->updated <= STATS_ACTIVE_SECS) ? '1' : '0';
	}
	$s->wt = !empty($nd->webtransceiver) ? '1' : '0';
	return $s;
}

// Calculate a node's stats from the stats data of the single and multi-node responses
function parseStatsData($s, $data, $linkCnt, $time) {
	$s->uptime = $data->apprptuptime;
	$s->keyups = $data->totalkeyups;
	$s->txtime = $data->totaltxtime;
	$s->kerchunks = $data->totalkerchunks;
	$s->avgTx = ($s->txtime && $s->keyups) ? round($s->txtime/$s->keyups) : '-';
	$s->txperday = ($s->uptime > 60 && $s->keyups) ? round($s->keyups/($s->uptime/86400)) : '-';
	$s->busyPct = ($s->uptime > 60 && $s->txtime > 10) ? round(100 * $s->txtime / $s->uptime) : '-';
	$s->linkCnt = $linkCnt;
	$s->keyed = ($data->keyed ?? false) ? '1' : '0';
	$s->keytime = $data->keytime ?? null;
	$s->time = $data->time;
	$s->timeAgo = max($time - $data->time, 0);
}

// If $json is given the request is a POST of that JSON text
function doWebRequest($url, $parms, &$error, &$retcode, $json=null) {
	global $AllScanVersion;
	// ASL asks that stats API requests identify the app. PHP does not send a User-Agent by default
	$userAgent = "AllScan $AllScanVersion";
	//$httpCodes = [400 => 'Timeout', 403 => 'Forbidden', 404 => 'Error', 429 => 'Too Many Requests'];
	if(function_exists('curl_init')) {
		$ch = curl_init();
		$timeout = ($json === null) ? 10 : 20;
		$def = [
			CURLOPT_URL => $url,
			CURLOPT_RETURNTRANSFER => true,
			CURLOPT_CONNECTTIMEOUT => $timeout,
			CURLOPT_TIMEOUT => $timeout,
			CURLOPT_USERAGENT => $userAgent,
			// Request compressed responses (all encodings curl supports, eg. gzip). They are decoded automatically
			CURLOPT_ENCODING => '',
		];
		curl_setopt_array($ch, $def);
		if($parms !== null) {
			curl_setopt($ch, CURLOPT_POST, true);
			$p = [];
			foreach($parms as $k=>$v)
				$p[] = "$k=$v";
			curl_setopt($ch, CURLOPT_POSTFIELDS, implode('&', $p));
		}
		if($json !== null) {
			curl_setopt($ch, CURLOPT_POST, true);
			curl_setopt($ch, CURLOPT_POSTFIELDS, $json);
			curl_setopt($ch, CURLOPT_HTTPHEADER, ['Content-Type: application/json', 'Accept: application/json']);
		}
		$result = curl_exec($ch);
		$retcode = curl_getinfo($ch, CURLINFO_HTTP_CODE);
		if(!$result) {
			$errno = curl_errno($ch);
			if($errno == 28) {
				$error = "Network response timeout";
			} else {
				$err = curl_error($ch);
				if($err)
					$error = "HTTP Error: $err";
				else if($retcode)
					$error = "HTTP return code $retcode";
				else
					$error = "Unknown HTTP error";
			}
			curl_close($ch);
			return null;
		}
		curl_close($ch);
	} else {
		ini_set('default_socket_timeout', 10);
		$opts = ['http' => ['protocol_version' => 1.1, 'user_agent' => $userAgent, 'header' => 'Connection: close']];
		if($json !== null) {
			$opts['http']['method'] = 'POST';
			$opts['http']['content'] = $json;
			$opts['http']['header'] = "Content-Type: application/json\r\nAccept: application/json\r\nConnection: close";
		}
		$ctx = stream_context_create($opts);
		$result = @file_get_contents($url, false, $ctx);
		// $http_response_header is not set if the request failed
		preg_match('/([0-9])\d+/', $http_response_header[0] ?? '', $matches);
		$retcode = intval($matches[0] ?? 0);
	}
	if($retcode != 200) {
		//$txt = array_key_exists($rc, $httpCodes) ? "$rc ($httpCodes[$rc])" : $rc;
		$error = "HTTP return code $retcode";
		return null;
	}
	return $result;
}

function sendData($data, $event='errMsg') {
	$resp = ['event' => $event, 'data' => $data];
	echo json_encode($resp);
	ob_flush();
	flush();
}
