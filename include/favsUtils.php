<?php

function showFavsSelect($files, $activeFile) {
	global $html;
	$out = $html->formOpen(getRequestUri(), 'get');
	$list = [];
	foreach($files as $f)
		$list[$f] = $f;
	$out .= $html->select('favsfile', 'Favorites File', $list, $activeFile, null, true, true);
	$out .= $html->formClose();
	echo $out . NL;
}

function validateFavsFile($file, &$msg, $checkExists=true) {
	// Allow A-Z a-z 0-9 . _ - [ ] chars in name / suffix
	if(!preg_match('/^[\/\w\-.\[\]]+$/', $file)) {
		$msg[] = error("Invalid filename. May contain only 'A-Z a-z 0-9 . _ - [ ]' chars");
		return false;
	}
	if(!preg_match('/.ini$/', $file)) {
		$msg[] = error("Invalid filename suffix");
		return false;
	}
	$name = basename($file, '.ini');
	if(strpos($name, 'favorites') !== 0) {
		$msg[] = error("Invalid Favorites filename");
		return false;
	}
	if($checkExists && !file_exists($file)) {
		$msg[] = error("Requested file not found");
		return null;
	}
	return true;
}

// Determine favorites file location(s). Check gCfg[favsIniLoc] locations and any files
// in the local dir or /etc/allscan/ dir named favorites*.ini
function findFavsFiles(&$activeFile) {
	global $gCfg;
	$files = [];
	// Search for files in local dir and /etc/allscan/ dir named favorites*.ini
	$ldir = asDir();
	$gdir = asDir(false);
	$files = glob("{$ldir}favorites*.ini");
	if(!is_array($files))
		$files = [];
	if($ldir !== $gdir) {
		$gfiles = glob("{$gdir}favorites*.ini");
		if(_count($gfiles))
			$files = array_merge($files, $gfiles);
	}
	// Build list, determine active file (first file found)
	$activeFile = '';
	foreach($gCfg[favsIniLoc] as $f) {
		if(!file_exists($f))
			continue;
		// convert to absolute path
		$f = realpath($f);
		if(!$activeFile)
			$activeFile = $f;
		if(!in_array($f, $files))
			$files[] = $f;
	}
	// Validate files
	$vfiles = [];
	foreach($files as $f) {
		$dbgmsg = [];
		if(validateFavsFile($f, $dbgmsg))
			$vfiles[] = $f;
	}
	if(!$activeFile && count($vfiles))
		$activeFile = $vfiles[0];
	return $vfiles;
}

function getFavsData($favsFile, $node, $astdb, &$msg) {
	// Read in favorites.ini
	$favs = [];
	$favcmds = [];
	$favList = [];
	$error = '';
	if(!isset($favsFile) || !$favsFile) {
		return ['favs' => $favs, 'favcmds' => $favcmds, 'favList' => $favList, 'error' => $error];
	}
	$favsIni = parse_ini_file($favsFile, true);
	if($favsIni === false) {
		$error = "Error parsing $favsFile. Check file format/permissions or create file with www-data writeable permissions.";
		return ['favs' => $favs, 'favcmds' => $favcmds, 'favList' => $favList, 'error' => $error];
	}
	// Combine [general] stanza with this node's stanza
	$favsCfg = ['label' => [], 'cmd' => []];
	if(isset($favsIni['general']))
		$favsCfg = array_merge($favsCfg, $favsIni['general']);
	if(isset($favsIni[$node])) {
		foreach($favsIni[$node] as $type => $arr) {
			if($type == 'label') {
				foreach($arr as $label)
					$favsCfg['label'][] = $label;
			} elseif($type == 'cmd') {
				foreach($arr as $cmd)
					$favsCfg['cmd'][] = $cmd;
			}
		}
	}
	// Check other node# stanzas. To prevent issues when later adding a favorite, read in and use all
	// favorites in the file even if for a different node#. Otherwise when adding a favorite to the end
	// of the file it might not get read back in if under a different node#. It's not clear what other apps
	// would be writing favorites only to a specific node# stanza rather than to 'general', but favs files
	// ideally should be interchangeable between various nodes. If someone needs to have different
	// favorites for different nodes it's probably better to do that by having separate favorites files.
	$fnodes = array_keys($favsIni);
	foreach($fnodes as $fnode) {
		if($fnode != $node && $fnode !== 'general') {
			$count = _count($favsIni[$fnode]['label']);
			if($count) {
				$msg[] = "Merging $count favorite(s) for node $fnode from $favsFile";
				foreach($favsIni[$fnode] as $type => $arr) {
					if($type == 'label') {
						foreach($arr as $label)
							$favsCfg['label'][] = $label;
					} elseif($type == 'cmd') {
						foreach($arr as $cmd)
							$favsCfg['cmd'][] = $cmd;
					}
				}
			}
		}
	}
	$favsCfg['label'] = array_map('trim', $favsCfg['label'] ?? []);
	$favsCfg['cmd'] = array_map('trim', $favsCfg['cmd'] ?? []);
	$favsnodes = [];
	$ignored = 0;
	foreach($favsCfg['cmd'] as $i => $c) {
		$label = $favsCfg['label'][$i] ?? '';
		if(!$c) {
			unset($favsCfg['cmd'][$i], $favsCfg['label'][$i]);
		} else {
			if(preg_match('/[0-9]{4,8}/', $c, $m) == 1) {
				// Ignore duplicate node #s
				if(array_search($m[0], $favsnodes) === false) {
					// Ignore favorites beyond the max
					if(count($favs) >= MAX_FAVS) {
						$ignored++;
						continue;
					}
					$favs[$i] = (object)['node'=>$m[0], 'label'=>$label, 'cmd'=>$c];
					$favsnodes[] = $m[0];
				}
			} else {
				$favcmds[$i] = (object)['label'=>$label, 'cmd'=>$c];
			}
		}
	}
	// if(count($favcmds))
		// varDump($favcmds);
	if($ignored)
		$msg[] = error("Favorites limit of " . MAX_FAVS . " exceeded. $ignored favorite(s) at the end of $favsFile ignored.");
	$msg[] = _count($favs) . " favorites read from $favsFile";
	$favList = buildFavList($favs, $astdb);
	return ['favs' => $favs, 'favcmds' => $favcmds, 'favList' => $favList, 'error' => $error];
}

function buildFavList($favs, $astdb) {
	// Combine favs node, label data with astdb data into favList
	$favList = [];
	$trimchars = " .,;\n\r\t\v\x00";
	foreach($favs as $n => $f) {
		if(array_key_exists($f->node, $astdb)) {
			list($x, $call, $desc, $loc) = $astdb[$f->node];
		} else {
			if($f->node < 3000000) {
				list($x, $call, $desc, $loc) = [$n, '-', '[Not in ASL DB]', '[Check Node Number]'];
			} else {
				$info = getELInfo($f->node);
				if(empty($info))
					list($x, $call, $desc, $loc) = [$n, '-', '[EchoLink Node]', '-'];
				else {
					if(preg_match('/(.*) (\[.*\])/', $info, $m) != 1)
						$m = [1=>'-', 2=>"[EchoLink $f->node]"];
					list($x, $call, $desc, $loc) = [$n, $m[1], $m[2], '-'];
				}
			}
		}
		// Te keep Favs table compact remove redundant text that exists in multiple fields
		$name = str_replace([$f->node, $call, $desc, $loc, ' ,'], ' ', $f->label);
		//$msg[] = "$x, $call, $desc, $loc, $f->label";
		//$msg[] = $name;
		// Remove unnecessary white space and punctuation
		foreach(['call', 'name', 'desc', 'loc'] as $var)
			$$var = trim(str_replace('  ', ' ', $$var), $trimchars);
		// Fix common misspellings
		foreach(['name', 'desc'] as $var)
			$$var = str_replace(['mhz', 'MHZ', 'hz'], ['MHz', 'MHz', 'Hz'], $$var);
		// Name is derived from favorites file text, but if that contained only redundant information to what
		// was in astdb and is thus now blank, use the call sign
		if(!$name)
			$name = $call;
		// Confirm call sign is present in name
		elseif(strpos($name, $call) === false && $call !== '-')
			$name = $call . ' ' . $name;
		// Many nodes in astdb have descriptive text in the name field but then a blank description. In this
		// case, to make the table look more consistent and clean move any text from the name (except for the
		// call sign) to the description column
		if(empty($desc) && strlen($name) > strlen($call) && strlen($call) > 2) {
			if(strpos($name, $call) === 0) {
				$desc = trim(substr($name, strlen($call)), $trimchars);
				$name = $call;
			}
		}
		// Remove redundant call sign data from the description
		if(strpos($name, $call) !== false && strpos($desc, "$call ") !== false)
			$desc = trim(str_replace($call, '', $desc), $trimchars);
		// Shorten long names, remove other redundant info
		$loc = str_replace([' [USA]'], '', $loc);
		if(strlen($name) > 33)
			$name = substr($name, 0, 33) . '&hellip;';
		//$msg[] = $name;
		$favList[] = [$n, $f->node, $name, $desc, $loc, NBSP, NBSP, NBSP, $name];
	}
	return $favList;
}

function getELInfo($n) {
	global $amicfg, $ami;
	static $fp;
	if( empty($amicfg->host) || empty($amicfg->port) ||
		empty($amicfg->user) || empty($amicfg->pass) || $fp === false ) {
		return;
	}
	// Login to AMI
	if(empty($ami)) {
		$ami = new AMI();
	}
	if(!isset($fp)) {
		$fp = $ami->connect($amicfg->host, $amicfg->port);
		if($fp === false) {
			return;
		}
		if($ami->login($fp, $amicfg->user, $amicfg->pass) === false) {
			unset($fp);
			return;
		}
	}
	return getAstInfo($fp, $n);
}
