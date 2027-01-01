#!/bin/bash
echo SET VARIABLE result $(hostname -I | cut -f1 -d' ')
